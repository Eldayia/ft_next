import {DatabaseSync, type SQLInputValue, type SQLOutputValue} from 'node:sqlite';
import {chmodSync, closeSync, lstatSync, mkdirSync, openSync, type Stats} from 'node:fs';
import path from 'node:path';
import {applySchema, SCHEMA_VERSION, schemaVersion} from '../../scripts/sqlite-schema.mjs';
import {root} from './paths.js';

// Base SQLite locale : elle remplace le pool PostgreSQL de db.ts, conservé intact
// pour l'empreinte du mécanisme de mise à jour. Rien n'est ouvert à l'import ;
// migrate() (ou le premier accès) ouvre la base et aucune migration de
// l'historique PostgreSQL n'est déclenchée ici (voir scripts/migrate-postgres.mjs).
// Toutes les écritures passent par une file unique sous BEGIN IMMEDIATE ; les
// lectures utilisent une connexion séparée, en WAL, donc déjà validées.
export const DATABASE_FILE='ft-next.db';
export const BUSY_TIMEOUT_MS=5000;

export function databasePath(env:NodeJS.ProcessEnv=process.env):string{
  const configured=env.FT_NEXT_DB_PATH;
  if(configured===undefined)return path.join(root,'.local',DATABASE_FILE);
  if(!path.isAbsolute(configured)||configured.includes('\0'))
    throw new Error('FT_NEXT_DB_PATH doit être un chemin absolu.');
  return configured;
}

type Row=Record<string,SQLOutputValue>;
export type Params=SQLInputValue[];
// Accès en écriture, disponible uniquement dans le rappel de transaction().
export interface Writer{
  get<T extends object=Row>(sql:string,...params:Params):T|undefined;
  all<T extends object=Row>(sql:string,...params:Params):T[];
  run(sql:string,...params:Params):void;
}
export interface UserRow{id:string;username:string;must_change:boolean}
export interface LearnerStateRow{userId:string;data:unknown}

let file='',writer:DatabaseSync|undefined,reader:DatabaseSync|undefined;
let queue:Promise<unknown>=Promise.resolve();

// node:sqlite renvoie des lignes à prototype nul ; on les normalise en objets
// ordinaires pour conserver la même forme que l'ancien pilote pg (drop-in).
const query=<T>(db:DatabaseSync,sql:string,params:Params,many:boolean):T=>{
  const statement=db.prepare(sql);
  if(many)return (statement.all(...params) as unknown[]).map(row=>({...row as object})) as T;
  const row=statement.get(...params) as unknown;
  return (row==null?row:{...row as object}) as T;
};
// Accès en lecture (connexion de lecture seule, données validées) ou d'écriture (dans transaction()).
const readerApi:Writer={
  get:<T extends object=Row>(sql:string,...params:Params)=>query<T|undefined>(reader!,sql,params,false),
  all:<T extends object=Row>(sql:string,...params:Params)=>query<T[]>(reader!,sql,params,true),
  run:()=>{throw new Error('LECTURE_SEULE : écriture refusée sur la connexion de lecture.');},
};
// Seul transaction() fournit cette vue : elle n'existe que pendant qu'une écriture est en cours.
const writerApi:Writer={
  get:<T extends object=Row>(sql:string,...params:Params)=>query<T|undefined>(writer!,sql,params,false),
  all:<T extends object=Row>(sql:string,...params:Params)=>query<T[]>(writer!,sql,params,true),
  run:(sql,...params)=>{writer!.prepare(sql).run(...params);},
};

// Dossier parent privé : un répertoire réel (jamais un lien symbolique final),
// appartenant à l'utilisateur courant sur POSIX et sans accès pour le groupe et
// les autres, resserré à 0700 quand il nous appartient. Windows n'a ni uid ni
// bits POSIX : seul le répertoire réel y est exigé. Le paramètre owner sert
// uniquement aux tests du refus sur un dossier d'un autre utilisateur.
export function assertPrivateDirectory(directory:string,owner?:number):void{
  const stat=lstatSync(directory); // lstat : un lien symbolique final est refusé, pas suivi
  if(!stat.isDirectory())throw new Error(`Le dossier de la base de données n'est pas un répertoire : ${directory}`);
  if(process.platform==='win32')return;
  const uid=owner??process.geteuid?.()??process.getuid?.();
  if(uid!==undefined&&stat.uid===uid){chmodSync(directory,0o700);return;}
  if(stat.mode&0o077)throw new Error(`Le dossier de la base de données n'est pas privé (accès groupe ou autres) : ${directory}`);
}
// Fichier 0600 dans un dossier 0700 : SQLite donne aux fichiers -wal/-shm les
// droits du fichier principal, créé vide ici avant la première ouverture.
// Chaque chemin existant est vérifié par lstat AVANT tout chmod : la base comme
// ses -wal/-shm doivent être des fichiers réels, jamais des liens symboliques,
// et rien n'est créé si l'un d'eux est refusé.
function privateFile(target:string){
  mkdirSync(path.dirname(target),{recursive:true,mode:0o700});
  assertPrivateDirectory(path.dirname(target));
  const present:string[]=[];
  for(const suffix of ['','-wal','-shm']){
    let stat:Stats|undefined;
    try{stat=lstatSync(target+suffix);}catch(e){
      if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;
    }
    if(!stat)continue;
    if(!stat.isFile())throw new Error(`La base de données n'est pas un fichier régulier : ${path.basename(target+suffix)}`);
    present.push(suffix);
  }
  if(!present.includes(''))closeSync(openSync(target,'wx',0o600));
  for(const suffix of present)chmodSync(target+suffix,0o600);
}
function connect(target:string,readOnly:boolean){
  const db=new DatabaseSync(target,{readOnly,timeout:BUSY_TIMEOUT_MS});
  db.exec(`PRAGMA busy_timeout=${BUSY_TIMEOUT_MS}`);
  if(!readOnly)db.exec('PRAGMA foreign_keys=ON');
  db.prepare('SELECT 1').get();
  return db;
}
function openWriter(){
  if(writer)return;
  const target=databasePath();
  privateFile(target);
  const db=connect(target,false);
  if(db.prepare('PRAGMA journal_mode=WAL').get()?.journal_mode!=='wal'){db.close();throw new Error('SQLITE_WAL_UNAVAILABLE : le mode WAL est indisponible.');}
  const version=schemaVersion(db);
  if(version>SCHEMA_VERSION){db.close();throw new Error(`DATABASE_NEWER : la base ${DATABASE_FILE} (schéma ${version}) provient d'une version plus récente de Ft_Next.`);}
  applySchema(db);
  file=target;writer=db;
}
function openReader(){
  openWriter();
  if(!reader)reader=connect(file,true);
}
function reset(){
  const w=writer,r=reader;
  writer=undefined;reader=undefined;
  try{r?.close();}finally{w?.close();}
}

// Écriture sérialisée : le rappel peut attendre (compilation, disque) en
// gardant sa transaction ; toute autre écriture attend dans la file. Une
// erreur, synchrone ou non, annule la transaction ; un rollback impossible
// ferme la connexion pour qu'elle soit rouverte proprement.
export function transaction<T>(fn:(db:Writer)=>T|Promise<T>):Promise<T>{
  const job=queue.then(async()=>{
    openWriter();
    const db=writer!;
    db.exec('BEGIN IMMEDIATE');
    let committed=false;
    try{
      const result=await fn(writerApi);
      db.exec('COMMIT');committed=true;
      return result;
    }finally{
      if(!committed){
        try{db.exec('ROLLBACK');}catch{reset();}
      }
    }
  });
  queue=job.then(()=>undefined,()=>undefined);
  return job;
}

// Lectures : connexion séparée en lecture seule, données validées uniquement.
export function get<T extends object=Row>(sql:string,...params:Params):T|undefined{
  openReader();
  return readerApi.get<T>(sql,...params);
}
export function all<T extends object=Row>(sql:string,...params:Params):T[]{
  openReader();
  return readerApi.all<T>(sql,...params);
}

export async function migrate():Promise<void>{openWriter();openReader();}
export async function closeDatabase():Promise<void>{
  await queue; // les écritures acceptées se terminent avant la fermeture
  reset();
}

// --- Utilisateurs et sessions ----------------------------------------------------
const user=(row:Row|undefined):UserRow|null=>row?{id:String(row.id),username:String(row.username),must_change:!!row.must_change}:null;
export function userByUsername(username:string):UserRow|null{
  return user(get('SELECT id,username,must_change FROM users WHERE username=?',username));
}
export function sessionUser(tokenHash:string,now:number):UserRow|null{
  return user(get('SELECT u.id AS id,u.username AS username,u.must_change AS must_change FROM auth_sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?',tokenHash,now));
}
// Utilisateur absent : créé dans la même transaction que sa session (deux
// connexions concurrentes sur un nouveau blaze donnent un seul utilisateur).
export function createSession(username:string,tokenHash:string,expiresAt:number,newUserId:()=>string):Promise<UserRow>{
  return transaction(db=>{
    let row=user(db.get('SELECT id,username,must_change FROM users WHERE username=?',username));
    if(!row){
      row={id:newUserId(),username,must_change:false};
      db.run('INSERT INTO users(id,username,password_hash,must_change) VALUES(?,?,?,0)',row.id,username,'');
    }
    db.run('INSERT INTO auth_sessions(token_hash,user_id,expires_at) VALUES(?,?,?)',tokenHash,row.id,expiresAt);
    return row;
  });
}
export function extendSession(tokenHash:string,expiresAt:number):Promise<void>{
  return transaction(db=>{db.run('UPDATE auth_sessions SET expires_at=? WHERE token_hash=?',expiresAt,tokenHash);});
}
export function deleteSession(tokenHash:string):Promise<void>{
  return transaction(db=>{db.run('DELETE FROM auth_sessions WHERE token_hash=?',tokenHash);});
}

// --- Progression -----------------------------------------------------------------
export function parseState(text:SQLOutputValue):unknown{
  if(typeof text!=='string')throw new Error('LEARNER_STATE_INVALID : donnée de progression absente.');
  try{return JSON.parse(text);}catch{throw new Error('LEARNER_STATE_INVALID : progression JSON illisible.');}
}
const stateOf=(db:Pick<Writer,'get'>,userId:string):unknown|null=>{
  const row=db.get<{data:string}>('SELECT data FROM learner_state WHERE user_id=?',userId);
  return row?parseState(row.data):null;
};
// Progression déjà validée (connexion de lecture).
export function learnerState(userId:string):unknown|null{
  openReader();
  return stateOf(readerApi,userId);
}
// Progression dans une transaction : lecture sur la connexion d'écriture, sous BEGIN IMMEDIATE.
export function learnerStateIn(db:Pick<Writer,'get'>,userId:string):unknown|null{
  return stateOf(db,userId);
}
export function learnerStateRows():LearnerStateRow[]{
  return all<{user_id:string;data:string}>('SELECT user_id,data FROM learner_state ORDER BY user_id')
    .map(r=>({userId:r.user_id,data:parseState(r.data)}));
}
export function learnerStateUserIds():string[]{
  return all<{user_id:string}>('SELECT user_id FROM learner_state ORDER BY user_id').map(r=>r.user_id);
}
