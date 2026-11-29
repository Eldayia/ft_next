import {createHash,randomBytes} from 'node:crypto';
import {constants as C,realpathSync} from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {Exercise,Mode} from '../core/types.js';

// Dossiers d'atelier du mode « IDE externe ». Tout ce qui est lu sur disque est
// traité comme non fiable (l'utilisateur, un IDE ou un autre compte local ont pu
// y toucher). Rien n'est jamais supprimé récursivement.
export const MAX_BYTES=256*1024;
export const MAX_CHARS=60000;
export const MARKER_NAME='.ft_next.json';
export const MARKER_MAX_BYTES=8192;
const OWNED_MAX_BYTES=1024*1024;
const MAX_OWNED=16;
const MAX_SCANNED_DIRS=500;
const HASH=/^[a-f0-9]{64}$/;
const ID=/^[A-Za-z0-9_-]{1,64}$/;
const OWNED_NAME=/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/;
const EXERCISE_ID=/^[a-z0-9_]{1,64}$/;
const EXERCISE_FILE=/^[a-z0-9_]{1,64}\.c$/;
const RESERVED_WINDOWS=/^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/;

export type WorkspaceErrorCode='WORKSPACE_DIR_INVALID'|'WORKSPACE_UNSAFE_PATH'|'WORKSPACE_FILE_INVALID'|'WORKSPACE_FOREIGN_MARKER'|'WORKSPACE_IO';
export class WorkspaceError extends Error{
  constructor(message:string,readonly code:WorkspaceErrorCode,readonly status=400){super(message);}
}
const unsafe=(message:string)=>new WorkspaceError(message,'WORKSPACE_UNSAFE_PATH',403);
const invalidFile=(message:string)=>new WorkspaceError(message,'WORKSPACE_FILE_INVALID',422);

export const sha256=(data:string|Buffer)=>createHash('sha256').update(data).digest('hex');
export const normalizeText=(text:string)=>text.replace(/\r\n/g,'\n');
export const hashText=(text:string)=>sha256(normalizeText(text));

// ---------------------------------------------------------------- chemins

export function slugify(name:string){
  const slug=name.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
    .replace(/[^a-z0-9_-]+/g,'-').replace(/-{2,}/g,'-').replace(/^[-_]+/,'').slice(0,24).replace(/[-_]+$/,'');
  return slug||'profil';
}
export function userDirName(username:string,userId:string){
  const hex=/^user-([a-f0-9]{6})/.exec(userId)?.[1]??sha256(userId).slice(0,6);
  return `${slugify(username)}-${hex}`;
}
export function isInside(parent:string,child:string,lib:typeof path=path){
  const rel=lib.relative(parent,child);
  return rel===''||(rel!=='..'&&!rel.startsWith('..'+lib.sep)&&!lib.isAbsolute(rel));
}
// POSIX : propriétaire = utilisateur courant et aucun droit d'écriture groupe/autres.
export function trustedOwner(st:{uid:number|bigint;mode:number|bigint}){
  return process.platform==='win32'||typeof process.getuid!=='function'||(Number(st.uid)===process.getuid()&&(Number(st.mode)&0o022)===0);
}
function realLoose(p:string):string{
  try{return realpathSync(p);}catch{
    const parent=path.dirname(p);
    return parent===p?p:path.join(realLoose(parent),path.basename(p));
  }
}
export function resolveWorkspaceRoot(options:{env:NodeJS.ProcessEnv;installRoot:string;home:string;platform?:NodeJS.Platform}):string{
  const win=(options.platform??process.platform)==='win32';
  const lib=win?path.win32:path;
  const configured=options.env.FT_NEXT_WORKSPACE_DIR;
  let root:string;
  if(configured!==undefined&&configured!==''){
    if(!lib.isAbsolute(configured)||configured.includes('\0'))throw new WorkspaceError('FT_NEXT_WORKSPACE_DIR doit être un chemin absolu.','WORKSPACE_DIR_INVALID');
    root=lib.resolve(configured);
    if(win&&!isInside(lib.resolve(options.home),root,lib))throw new WorkspaceError('Sous Windows, FT_NEXT_WORKSPACE_DIR doit rester dans le dossier utilisateur (%USERPROFILE%).','WORKSPACE_DIR_INVALID');
  }else root=lib.join(options.home,'ft_next_rendu');
  const install=lib.resolve(options.installRoot);
  for(const [a,b] of [[root,install],[realLoose(root),realLoose(install)]])
    if(isInside(a,b,lib)||isInside(b,a,lib))throw new WorkspaceError('Le dossier des rendus ne peut ni contenir ni être contenu dans le dossier d’installation de Ft_Next.','WORKSPACE_DIR_INVALID');
  return root;
}

export type WorkspacePaths={root:string;userDir:string;exerciseId:string;file:string;dir:string;filePath:string};
export function workspacePaths(root:string,who:{username:string;userId:string},exercise:{id:string;file:string}):WorkspacePaths{
  if(!EXERCISE_ID.test(exercise.id)||RESERVED_WINDOWS.test(exercise.id))throw unsafe('Identifiant d’exercice non utilisable comme dossier.');
  if(!EXERCISE_FILE.test(exercise.file)||RESERVED_WINDOWS.test(exercise.file.slice(0,-2)))throw unsafe('Nom de fichier de rendu non utilisable.');
  const userDir=userDirName(who.username,who.userId);
  const dir=path.join(root,userDir,exercise.id);
  return {root,userDir,exerciseId:exercise.id,file:exercise.file,dir,filePath:path.join(dir,exercise.file)};
}

// ------------------------------------------------------------ confinement

async function lstatOrNull<T extends boolean=false>(p:string,bigint?:T){
  try{return await fs.lstat(p,{bigint:bigint as T});}catch(e:any){
    if(e.code==='ENOENT'||e.code==='ENOTDIR')return null;
    throw e;
  }
}
const ioError=(e:any)=>e instanceof WorkspaceError?e:new WorkspaceError(`Accès au dossier des rendus impossible (${e?.code??'erreur'}).`,'WORKSPACE_IO',500);
async function retryWindows<T>(fn:()=>Promise<T>):Promise<T>{
  for(let attempt=0;;attempt++){
    try{return await fn();}catch(e:any){
      if(process.platform!=='win32'||attempt>=4||!['EBUSY','EPERM','EACCES'].includes(e.code))throw e;
      await new Promise(resolve=>setTimeout(resolve,40*(attempt+1)));
    }
  }
}

// Chaque composant sous la racine doit être un vrai dossier (lstat) ; la racine
// elle-même peut être un lien, résolu une seule fois. Renvoie null si le dossier
// n'existe pas et que `create` est faux.
export async function confineDir(p:WorkspacePaths,create:boolean):Promise<string|null>{
  try{
    let rootStat=await lstatOrNull(p.root);
    if(!rootStat){
      if(!create)return null;
      await fs.mkdir(p.root,{recursive:true,mode:0o700});
      rootStat=await lstatOrNull(p.root);
      if(!rootStat)throw unsafe('Dossier des rendus introuvable après création.');
    }
    const realRoot=await fs.realpath(p.root);
    const realRootStat=await fs.stat(realRoot);
    if(!realRootStat.isDirectory())throw unsafe('La racine des rendus n’est pas un dossier.');
    if(!trustedOwner(realRootStat))throw unsafe('La racine des rendus doit appartenir à ton compte et ne pas être modifiable par d’autres : refusé.');
    let current=realRoot;
    for(const segment of [p.userDir,p.exerciseId]){
      current=path.join(current,segment);
      let st=await lstatOrNull(current);
      if(!st){
        if(!create)return null;
        try{await fs.mkdir(current,{mode:0o700});}catch(e:any){if(e.code!=='EEXIST')throw e;}
        st=await lstatOrNull(current);
      }
      if(!st||st.isSymbolicLink()||!st.isDirectory())throw unsafe('Un dossier des rendus est un lien ou n’est pas un dossier : refusé.');
      if(!trustedOwner(st))throw unsafe('Un dossier des rendus n’appartient pas à ton compte ou est modifiable par d’autres : refusé.');
    }
    const real=await fs.realpath(current);
    const fold=(v:string)=>process.platform==='win32'?v.toLowerCase():v;
    if(!isInside(realRoot,real)||fold(real)!==fold(current))throw unsafe('Le dossier des rendus sort de sa racine : refusé.');
    return real;
  }catch(e){throw ioError(e);}
}

// ---------------------------------------------------------------- lecture

type Raw={buf:Buffer;size:number;mtimeMs:number};
async function readRegular(full:string,max:number,tooBig:string):Promise<Raw|null>{
  const before=await lstatOrNull(full,true);
  if(!before)return null;
  if(before.isSymbolicLink())throw unsafe('Le fichier est un lien symbolique : refusé.');
  if(!before.isFile())throw unsafe('Le fichier de rendu n’est pas un fichier régulier.');
  const noFollow=C.O_NOFOLLOW??0;
  let fh;
  try{fh=await retryWindows(()=>fs.open(full,C.O_RDONLY|noFollow|(C.O_NONBLOCK??0)));}
  catch(e:any){
    if(e.code==='ENOENT')return null;
    if(e.code==='ELOOP')throw unsafe('Le fichier est un lien symbolique : refusé.');
    throw e;
  }
  try{
    const st=await fh.stat({bigint:true});
    if(!st.isFile())throw unsafe('Le fichier de rendu n’est pas un fichier régulier.');
    // Sans O_NOFOLLOW (Windows) : le fichier ouvert doit être celui qu'on a inspecté.
    if(!noFollow&&(st.dev!==before.dev||st.ino!==before.ino))throw unsafe('Le fichier a changé pendant la lecture : refusé.');
    if(st.size>BigInt(max))throw invalidFile(tooBig);
    const buf=Buffer.alloc(Number(st.size)+1);
    let read=0;
    for(;;){
      const {bytesRead}=await fh.read(buf,read,buf.length-read,read);
      if(!bytesRead)break;
      read+=bytesRead;
      if(read>Number(st.size))throw invalidFile(tooBig);
    }
    return {buf:buf.subarray(0,read),size:read,mtimeMs:Number(st.mtimeMs)};
  }finally{await fh.close();}
}

export type DiskFile={exists:false}|{exists:true;text:string;hash:string;rawHash:string;size:number;mtimeMs:number};
export function decodeSource(buf:Buffer):string{
  let text:string;
  try{text=new TextDecoder('utf-8',{fatal:true}).decode(buf);}
  catch{throw invalidFile('Le fichier n’est pas de l’UTF-8 valide : enregistre-le en UTF-8.');}
  if(text.includes('\0'))throw invalidFile('Le fichier contient un octet nul : ce n’est pas du texte C.');
  text=normalizeText(text);
  if(text.length>MAX_CHARS)throw invalidFile(`Le fichier dépasse ${MAX_CHARS.toLocaleString('fr-FR')} caractères.`);
  return text;
}
export async function readWorkspaceFile(p:WorkspacePaths):Promise<DiskFile>{
  try{
    const dir=await confineDir(p,false);
    if(!dir)return {exists:false};
    const raw=await readRegular(path.join(dir,p.file),MAX_BYTES,'Le fichier dépasse 256 Ko.');
    if(!raw)return {exists:false};
    const text=decodeSource(raw.buf);
    return {exists:true,text,hash:sha256(text),rawHash:sha256(raw.buf),size:raw.size,mtimeMs:raw.mtimeMs};
  }catch(e){throw ioError(e);}
}

// --------------------------------------------------------------- écriture

async function writeAtomic(dir:string,name:string,content:string){
  const target=path.join(dir,name);
  const existing=await lstatOrNull(target);
  if(existing&&(existing.isSymbolicLink()||!existing.isFile()))throw unsafe('Le fichier cible est un lien ou n’est pas un fichier régulier : refusé.');
  const tmp=path.join(dir,`.${name}.${randomBytes(6).toString('hex')}.tmp`);
  const fh=await fs.open(tmp,'wx',0o600);
  try{
    await fh.writeFile(content,'utf8');
    await fh.sync();
    await fh.close();
    await retryWindows(()=>fs.rename(tmp,target));
  }catch(e){
    await fh.close().catch(()=>{});
    await fs.unlink(tmp).catch(()=>{});
    throw e;
  }
}
export async function writeWorkspaceFile(p:WorkspacePaths,text:string){
  try{
    const dir=await confineDir(p,true);
    await writeAtomic(dir!,p.file,text);
    return {hash:hashText(text),rawHash:sha256(Buffer.from(text,'utf8'))};
  }catch(e){throw ioError(e);}
}
export const backupStamp=(now:number)=>new Date(now).toISOString().replace(/[-:]/g,'').replace(/\.\d+Z$/,'Z');
// Renomme le fichier existant en <f>.ft_next-<horodatage>.bak (jamais d'écrasement).
export async function backupWorkspaceFile(p:WorkspacePaths,now=Date.now()):Promise<string|null>{
  try{
    const dir=await confineDir(p,false);
    if(!dir)return null;
    const source=path.join(dir,p.file);
    if(!await lstatOrNull(source))return null;
    for(let n=0;n<50;n++){
      const name=`${p.file}.ft_next-${backupStamp(now)}${n?`-${n}`:''}.bak`;
      if(await lstatOrNull(path.join(dir,name)))continue;
      await retryWindows(()=>fs.rename(source,path.join(dir,name)));
      return name;
    }
    throw new WorkspaceError('Impossible de choisir un nom de sauvegarde libre.','WORKSPACE_IO',500);
  }catch(e){throw ioError(e);}
}

// ---------------------------------------------------------------- marqueur

export type Marker={app:'Ft_Next';v:1;userId:string;attemptId:string;exerciseId:string;file:string;lastHash:string;owned:Record<string,string>};
export function parseMarker(raw:string):Marker|null{
  let data:any;
  try{data=JSON.parse(raw);}catch{return null;}
  if(typeof data!=='object'||data===null||Array.isArray(data))return null;
  if(data.app!=='Ft_Next'||data.v!==1)return null;
  if(![data.userId,data.attemptId].every(v=>typeof v==='string'&&ID.test(v)))return null;
  if(typeof data.exerciseId!=='string'||!EXERCISE_ID.test(data.exerciseId))return null;
  if(typeof data.file!=='string'||!EXERCISE_FILE.test(data.file))return null;
  if(typeof data.lastHash!=='string'||!HASH.test(data.lastHash))return null;
  const owned=data.owned;
  if(typeof owned!=='object'||owned===null||Array.isArray(owned))return null;
  const entries=Object.entries(owned);
  if(entries.length>MAX_OWNED)return null;
  const clean:Record<string,string>=Object.create(null);
  for(const [name,hash] of entries){
    if(!OWNED_NAME.test(name)||name===MARKER_NAME||typeof hash!=='string'||!HASH.test(hash))return null;
    clean[name]=hash;
  }
  return {app:'Ft_Next',v:1,userId:data.userId,attemptId:data.attemptId,exerciseId:data.exerciseId,file:data.file,lastHash:data.lastHash,owned:{...clean}};
}
async function readMarkerIn(dir:string):Promise<Marker|null>{
  try{
    const raw=await readRegular(path.join(dir,MARKER_NAME),MARKER_MAX_BYTES,'Marqueur trop volumineux.');
    return raw?parseMarker(raw.buf.toString('utf8')):null;
  }catch{return null;}
}
export async function readMarker(p:WorkspacePaths):Promise<Marker|null>{
  const dir=await confineDir(p,false).catch(()=>null);
  return dir?readMarkerIn(dir):null;
}
export async function writeMarker(p:WorkspacePaths,marker:Marker){
  try{
    const dir=await confineDir(p,true);
    await writeAtomic(dir!,MARKER_NAME,JSON.stringify(marker));
  }catch(e){throw ioError(e);}
}

// ----------------------------------------------------------- table d'activation

export type UnreadableDisk={exists:true;unreadable:string;size?:number;mtimeMs?:number};
export type EnableDecision={action:'write'|'nothing'}|{action:'conflict';reason:'modified'|'no-marker'|'other-attempt'|'unreadable'};
export function decideEnable(disk:DiskFile|UnreadableDisk,marker:Marker|null,attemptId:string,code:string):EnableDecision{
  if('unreadable' in disk)return {action:'conflict',reason:'unreadable'};
  if(!disk.exists)return {action:'write'};
  if(disk.hash===hashText(code))return {action:'nothing'};
  if(marker&&marker.attemptId===attemptId&&disk.hash===marker.lastHash)return {action:'write'};
  return {action:'conflict',reason:!marker?'no-marker':marker.attemptId!==attemptId?'other-attempt':'modified'};
}

// ------------------------------------------------------------ fichiers bonus

export type WorkspaceExercise=Pick<Exercise,'id'|'title'|'statement'|'prototype'|'expectedFiles'|'allowedFunctions'|'testCases'>;
export const hasBonusFiles=(mode:Mode)=>mode==='free'||mode==='timed_normal';
const comment=(text:string)=>text.replace(/\*\//g,'* /');
const isProgram=(e:WorkspaceExercise)=>/\bmain\s*\(/.test(e.prototype);
const visibleCases=(e:WorkspaceExercise)=>e.testCases.filter(t=>!t.hidden);

export function bonusFiles(exercise:WorkspaceExercise,mode:Mode):Record<string,string>{
  const file=exercise.expectedFiles[0];
  const files:Record<string,string>={};
  files['subject.txt']=subjectText(exercise,file);
  if(!hasBonusFiles(mode))return files;
  const program=isProgram(exercise);
  const allowed=exercise.allowedFunctions.filter(name=>/^[A-Za-z_][A-Za-z0-9_]*$/.test(name));
  const symbols=['__stack_chk_fail','__stack_chk_guard','_GLOBAL_OFFSET_TABLE_',...allowed].join('|');
  const include=program?'':' -include prototype.h';
  const sources=program?'$(FILE)':'$(FILE) main.c';
  files['Makefile']=[
    '# Outils locaux Ft_Next : jamais évalués par l’application.',
    'CC     = cc',
    'CFLAGS = -Wall -Wextra -Werror',
    `FILE   = ${file}`,
    'OBJ    = ft_check.o',
    'BIN    = ft_test',
    '',
    '.PHONY: all check symbols clean',
    '',
    'all:',
    `\t$(CC) $(CFLAGS)${include} ${sources} -o $(BIN)`,
    '',
    '# Même compilation que le runner (norme C11, sans builtins).',
    'check:',
    `\t$(CC) $(CFLAGS) -std=c11 -fno-builtin${include} -c $(FILE) -o $(OBJ)`,
    '',
    'symbols: check',
    `\t@bad=$$(nm -u $(OBJ) | awk '{print $$NF}' | grep -v -x -E '${symbols}' || true); \\`,
    '\tif [ -n "$$bad" ]; then echo "Fonctions non autorisées :"; echo "$$bad"; exit 1; else echo "Symboles : OK"; fi',
    '',
    'clean:',
    '\trm -f $(OBJ) $(BIN)',
    '',
  ].join('\n');
  if(!program){
    files['prototype.h']=`#ifndef FT_NEXT_PROTOTYPE_H\n#define FT_NEXT_PROTOTYPE_H\n\n${exercise.prototype}\n\n#endif\n`;
    const examples=visibleCases(exercise).map(t=>` *   ${comment(JSON.stringify(t.args))} -> ${comment(JSON.stringify(t.expected))}`);
    files['main.c']=[
      '/* main.c : fichier de test local, jamais rendu ni évalué par Ft_Next. */',
      '#include <stdio.h>',
      '#include <stdlib.h>',
      '#include "prototype.h"',
      '',
      '/*',
      ` * Exemples visibles pour ${exercise.id} (arguments -> sortie attendue) :`,
      ...examples,
      ' */',
      'int\tmain(int argc, char **argv)',
      '{',
      '\t(void)argc;',
      '\t(void)argv;',
      '\t/* Appelle ta fonction ici. */',
      '\treturn (0);',
      '}',
      '',
    ].join('\n');
  }
  files['README.txt']=readmeText(file,program);
  return files;
}
function subjectText(e:WorkspaceExercise,file:string){
  const allowed=e.allowedFunctions.length?e.allowedFunctions.join(', '):'aucune';
  const examples=visibleCases(e).map(t=>`  ${JSON.stringify(t.args)} -> ${JSON.stringify(t.expected)}`);
  return [e.title,'='.repeat(Math.max(3,e.title.length)),'',`Fichier à rendre : ${file}`,`Fonctions autorisées : ${allowed}`,'','Prototype :',e.prototype,'',e.statement,'',
    ...(examples.length?['Exemples visibles (arguments -> sortie attendue) :',...examples,'']:[])].join('\n');
}
function readmeText(file:string,program:boolean){
  return [
    'Dossier de travail Ft_Next',
    '==========================','',
    `Le fichier ${file} est ton rendu : Ft_Next le relit à chaque compilation depuis l’application.`,
    'Les autres fichiers sont des aides locales ; Ft_Next ne les lit jamais.','',
    'make          compile ton rendu'+(program?'':' avec main.c')+' (-Wall -Wextra -Werror)',
    'make check    compile comme le runner (-std=c11 -fno-builtin)',
    'make symbols  liste les fonctions externes non autorisées',
    'make clean    supprime les fichiers produits','',
    ...(program?[]:['main.c est un squelette de test : il ne contient volontairement aucun cas caché.','']),
    'Sous Windows, make et cc ne sont pas fournis : utilise WSL, ou compile depuis l’application.','',
  ].join('\n');
}

async function createBonus(dir:string,files:Record<string,string>,known:Record<string,string>):Promise<{created:Record<string,string>;warnings:string[]}>{
  const created:Record<string,string>={},warnings:string[]=[];
  for(const [name,content] of Object.entries(files)){
    try{
      const fh=await fs.open(path.join(dir,name),'wx',0o600);
      try{await fh.writeFile(content,'utf8');}finally{await fh.close();}
      created[name]=sha256(Buffer.from(content,'utf8'));
    }catch(e:any){
      if(e.code!=='EEXIST')throw e;
      // Un fichier préexistant que Ft_Next n'a pas créé est conservé, signalé, jamais « owned ».
      if(!(name in known))warnings.push(`Le fichier « ${name} » existait déjà et n’a pas été créé par Ft_Next : il est conservé tel quel.`);
    }
  }
  return {created,warnings};
}

// -------------------------------------------------- orchestration par tentative

export type WorkspaceCtx={root:string;userId:string;username:string;attemptId:string;mode:Mode;exercise:WorkspaceExercise};
export const ctxPaths=(c:WorkspaceCtx)=>workspacePaths(c.root,{username:c.username,userId:c.userId},{id:c.exercise.id,file:c.exercise.expectedFiles[0]});
const markerFor=(c:WorkspaceCtx,lastHash:string,owned:Record<string,string>):Marker=>({app:'Ft_Next',v:1,userId:c.userId,attemptId:c.attemptId,exerciseId:c.exercise.id,file:c.exercise.expectedFiles[0],lastHash,owned});

export type ConflictInfo={reason:'modified'|'no-marker'|'other-attempt'|'unreadable';size:number|null;mtimeMs:number|null;detail?:string;options:('keep-file'|'keep-app'|'cancel')[]};
export type EnableResult={ok:true;code:string;backup:string|null;warnings:string[];marker:Marker}|{ok:false;conflict:ConflictInfo};

async function readForEnable(p:WorkspacePaths):Promise<DiskFile|UnreadableDisk>{
  try{return await readWorkspaceFile(p);}catch(e){
    if(e instanceof WorkspaceError&&e.code==='WORKSPACE_FILE_INVALID'){
      const st=await fs.lstat(p.filePath).catch(()=>null);
      return {exists:true,unreadable:e.message,size:st?.size,mtimeMs:st?.mtimeMs};
    }
    throw e;
  }
}
// Sauvegarde exclusive de la version de l'application avant d'adopter le fichier du disque.
async function backupAppVersion(p:WorkspacePaths,code:string,now:number):Promise<string>{
  const dir=(await confineDir(p,true))!;
  for(let n=0;n<50;n++){
    const name=`${p.file}.ft_next-app-${backupStamp(now)}${n?`-${n}`:''}.bak`;
    try{
      const fh=await fs.open(path.join(dir,name),'wx',0o600);
      try{await fh.writeFile(code,'utf8');}finally{await fh.close();}
      return name;
    }catch(e:any){if(e.code!=='EEXIST')throw ioError(e);}
  }
  throw new WorkspaceError('Impossible de choisir un nom de sauvegarde libre.','WORKSPACE_IO',500);
}
// Le marqueur n'est PAS écrit ici : l'appelant le persiste (persistMarker) après le COMMIT.
export async function enableWorkspace(c:WorkspaceCtx,code:string,resolve?:'keep-file'|'keep-app',now=Date.now()):Promise<EnableResult>{
  const p=ctxPaths(c);
  const disk=await readForEnable(p);
  const marker=await readMarker(p);
  const decision=decideEnable(disk,marker,c.attemptId,code);
  let finalCode=code,backup:string|null=null,lastHash:string,rawHash:string,adopted=false;
  if(decision.action==='conflict'){
    if(!resolve){
      const readable=!('unreadable' in disk)&&disk.exists;
      return {ok:false,conflict:{reason:decision.reason,size:disk.exists?(disk.size??null):null,mtimeMs:disk.exists?(disk.mtimeMs??null):null,
        ...('unreadable' in disk?{detail:disk.unreadable}:{}),options:readable?['keep-file','keep-app','cancel']:['keep-app','cancel']}};
    }
    if(resolve==='keep-file'){
      if(!disk.exists||'unreadable' in disk)throw invalidFile('Le fichier du disque n’est pas lisible : choisis de garder la version de l’application.');
      backup=await backupAppVersion(p,code,now);
      finalCode=disk.text;lastHash=disk.hash;rawHash=disk.rawHash;adopted=true;
    }else{
      backup=await backupWorkspaceFile(p,now);
      ({hash:lastHash,rawHash}=await writeWorkspaceFile(p,code));
    }
  }else if(decision.action==='write'){
    ({hash:lastHash,rawHash}=await writeWorkspaceFile(p,code));
  }else{
    const same=disk as Extract<DiskFile,{exists:true}>;
    lastHash=same.hash;rawHash=same.rawHash;
  }
  const dir=(await confineDir(p,true))!;
  const known=marker?.owned??{};
  let bonus:{created:Record<string,string>;warnings:string[]};
  try{bonus=await createBonus(dir,bonusFiles(c.exercise,c.mode),known);}catch(e){throw ioError(e);}
  const owned:Record<string,string>={...known,...bonus.created};
  if(adopted)delete owned[p.file];else owned[p.file]=rawHash;
  for(const name of Object.keys(owned))if(!OWNED_NAME.test(name))delete owned[name];
  if(Object.keys(owned).length>MAX_OWNED)throw new WorkspaceError('Trop de fichiers gérés dans le dossier.','WORKSPACE_IO',500);
  return {ok:true,code:finalCode,backup,warnings:bonus.warnings,marker:markerFor(c,lastHash,owned)};
}
export const persistMarker=(c:WorkspaceCtx,marker:Marker)=>writeMarker(ctxPaths(c),marker);

export type SyncResult={changed:boolean;code:string;hash:string;missing:boolean;marker?:Marker};
// Lecture seule côté disque hors marqueur : `marker` (à persister après COMMIT) n'est
// renvoyé que s'il doit être mis à jour. Un marqueur d'une autre tentative/utilisateur interdit l'import.
export async function syncWorkspace(c:WorkspaceCtx,currentCode:string):Promise<SyncResult>{
  const p=ctxPaths(c);
  const disk=await readWorkspaceFile(p);
  if(!disk.exists)return {changed:false,code:currentCode,hash:hashText(currentCode),missing:true};
  const marker=await readMarker(p);
  if(marker&&(marker.attemptId!==c.attemptId||marker.userId!==c.userId))
    throw new WorkspaceError('Ce dossier appartient à une autre tentative : désactive puis réactive le mode IDE pour résoudre le conflit.','WORKSPACE_FOREIGN_MARKER',409);
  const changed=disk.hash!==hashText(currentCode);
  let update:Marker|undefined;
  if(marker){
    const owned=p.file in marker.owned?{...marker.owned,[p.file]:disk.rawHash}:marker.owned;
    if(marker.lastHash!==disk.hash||owned[p.file]!==marker.owned[p.file])update={...marker,lastHash:disk.hash,owned};
  }
  const code=changed?disk.text:currentCode;
  return {changed,code,hash:hashText(code),missing:false,...(update?{marker:update}:{})};
}

export type PeekResult={dir:string;filePath:string;exists:boolean;size?:number;mtimeMs?:number;differs?:boolean;error?:string};
export async function peekWorkspace(c:WorkspaceCtx,currentCode:string):Promise<PeekResult>{
  const p=ctxPaths(c);
  try{
    const disk=await readWorkspaceFile(p);
    if(!disk.exists)return {dir:p.dir,filePath:p.filePath,exists:false};
    return {dir:p.dir,filePath:p.filePath,exists:true,size:disk.size,mtimeMs:disk.mtimeMs,differs:disk.hash!==hashText(currentCode)};
  }catch(e){
    if(e instanceof WorkspaceError)return {dir:p.dir,filePath:p.filePath,exists:true,error:e.message};
    throw e;
  }
}

// --------------------------------------------------------- nettoyage prudent

export type CleanupReport={scanned:number;removed:string[];kept:{path:string;reason:string}[]};
// Ne supprime que les fichiers `owned` inchangés d'une tentative EXISTANTE et terminée
// (tentative inconnue : tout est conservé), puis le marqueur et le dossier s'ils sont
// vides (rmdir, jamais récursif). Chaque fichier est d'abord renommé en corbeille locale,
// son hash recalculé, puis supprimé ou restauré (fenêtre TOCTOU).
export async function cleanupWorkspaces(options:{root:string;isFinished:(userId:string,attemptId:string)=>boolean|Promise<boolean>;onlyUserDir?:string}):Promise<CleanupReport>{
  const report:CleanupReport={scanned:0,removed:[],kept:[]};
  let realRoot:string='';
  // Relative to the resolved root: entries are walked from realRoot, and on Windows the
  // given root may be a short 8.3 alias (RUNNER~1) of the same directory.
  const rel=(full:string)=>path.relative(realRoot||options.root,full)||'.';
  try{
    if(!await lstatOrNull(options.root))return report;
    realRoot=await fs.realpath(options.root);
    if(!trustedOwner(await fs.stat(realRoot)))return report;
  }catch{return report;}
  const subdirs=async(dir:string)=>{
    const out:string[]=[];
    for(const entry of await fs.readdir(dir).catch(()=>[] as string[])){
      const full=path.join(dir,entry);
      const st=await lstatOrNull(full).catch(()=>null);
      if(st&&st.isDirectory()&&!st.isSymbolicLink()&&trustedOwner(st))out.push(full);
    }
    return out;
  };
  const removeIfUnchanged=async(dir:string,name:string,hash:string)=>{
    const full=path.join(dir,name);
    const st=await lstatOrNull(full);
    if(!st||!st.isFile()||st.isSymbolicLink()||st.size>OWNED_MAX_BYTES)return;
    const first=await readRegular(full,OWNED_MAX_BYTES,'trop volumineux');
    if(!first||sha256(first.buf)!==hash)return;
    const trash=path.join(dir,`.ft_next-trash-${randomBytes(6).toString('hex')}`);
    await fs.rename(full,trash);
    const again=await readRegular(trash,OWNED_MAX_BYTES,'trop volumineux').catch(()=>null);
    if(again&&sha256(again.buf)===hash){await fs.unlink(trash);report.removed.push(rel(full));return;}
    if(!await lstatOrNull(full))await fs.rename(trash,full);
  };
  for(const userDir of await subdirs(realRoot)){
    if(options.onlyUserDir!==undefined&&path.basename(userDir)!==options.onlyUserDir)continue;
    for(const dir of await subdirs(userDir)){
      if(report.scanned>=MAX_SCANNED_DIRS)return report;
      report.scanned++;
      const marker=await readMarkerIn(dir);
      if(!marker||marker.exerciseId!==path.basename(dir))continue;
      if(!await options.isFinished(marker.userId,marker.attemptId)){report.kept.push({path:rel(dir),reason:'tentative en cours ou inconnue'});continue;}
      for(const [name,hash] of Object.entries(marker.owned)){
        try{await removeIfUnchanged(dir,name,hash);}catch{/* conservé : traité comme fichier restant */}
      }
      const rest=(await fs.readdir(dir).catch(()=>[] as string[])).filter(n=>n!==MARKER_NAME);
      if(rest.length){
        for(const name of rest)report.kept.push({path:rel(path.join(dir,name)),reason:marker.owned[name]?'modifié depuis la dernière synchronisation':'non géré par Ft_Next'});
        continue;
      }
      const markerPath=path.join(dir,MARKER_NAME);
      try{
        await fs.unlink(markerPath);
        try{await fs.rmdir(dir);}
        catch(e){
          // Dossier verrouillé (EBUSY) ou rempli entre-temps : le marqueur est remis.
          await writeAtomic(dir,MARKER_NAME,JSON.stringify(marker)).catch(()=>{});
          throw e;
        }
        report.removed.push(rel(dir));
        await fs.rmdir(userDir).catch(()=>{});
      }catch{report.kept.push({path:rel(dir),reason:'dossier non vidé'});}
    }
  }
  return report;
}
