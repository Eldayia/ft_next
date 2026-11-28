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

export type WorkspaceErrorCode='WORKSPACE_DIR_INVALID'|'WORKSPACE_UNSAFE_PATH'|'WORKSPACE_FILE_INVALID'|'WORKSPACE_IO';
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
export function isInside(parent:string,child:string){
  const rel=path.relative(parent,child);
  return rel===''||(rel!=='..'&&!rel.startsWith('..'+path.sep)&&!path.isAbsolute(rel));
}
function realLoose(p:string):string{
  try{return realpathSync(p);}catch{
    const parent=path.dirname(p);
    return parent===p?p:path.join(realLoose(parent),path.basename(p));
  }
}
export function resolveWorkspaceRoot(options:{env:NodeJS.ProcessEnv;installRoot:string;home:string}):string{
  const configured=options.env.FT_NEXT_WORKSPACE_DIR;
  let root:string;
  if(configured!==undefined&&configured!==''){
    if(!path.isAbsolute(configured)||configured.includes('\0'))throw new WorkspaceError('FT_NEXT_WORKSPACE_DIR doit être un chemin absolu.','WORKSPACE_DIR_INVALID');
    root=path.resolve(configured);
  }else root=path.join(options.home,'ft_next_rendu');
  const install=path.resolve(options.installRoot);
  for(const [a,b] of [[root,install],[realLoose(root),realLoose(install)]])
    if(isInside(a,b)||isInside(b,a))throw new WorkspaceError('Le dossier des rendus ne peut ni contenir ni être contenu dans le dossier d’installation de Ft_Next.','WORKSPACE_DIR_INVALID');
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
    if(!(await fs.stat(realRoot)).isDirectory())throw unsafe('La racine des rendus n’est pas un dossier.');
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

async function createBonus(dir:string,files:Record<string,string>):Promise<Record<string,string>>{
  const created:Record<string,string>={};
  for(const [name,content] of Object.entries(files)){
    try{
      const fh=await fs.open(path.join(dir,name),'wx',0o600);
      try{await fh.writeFile(content,'utf8');}finally{await fh.close();}
      created[name]=sha256(Buffer.from(content,'utf8'));
    }catch(e:any){if(e.code!=='EEXIST')throw e;}
  }
  return created;
}

// -------------------------------------------------- orchestration par tentative

export type WorkspaceCtx={root:string;userId:string;username:string;attemptId:string;mode:Mode;exercise:WorkspaceExercise};
export const ctxPaths=(c:WorkspaceCtx)=>workspacePaths(c.root,{username:c.username,userId:c.userId},{id:c.exercise.id,file:c.exercise.expectedFiles[0]});
const markerFor=(c:WorkspaceCtx,lastHash:string,owned:Record<string,string>):Marker=>({app:'Ft_Next',v:1,userId:c.userId,attemptId:c.attemptId,exerciseId:c.exercise.id,file:c.exercise.expectedFiles[0],lastHash,owned});

export type ConflictInfo={reason:'modified'|'no-marker'|'other-attempt'|'unreadable';size:number|null;mtimeMs:number|null;detail?:string;options:('keep-file'|'keep-app'|'cancel')[]};
export type EnableResult={ok:true;code:string;backup:string|null}|{ok:false;conflict:ConflictInfo};

async function readForEnable(p:WorkspacePaths):Promise<DiskFile|UnreadableDisk>{
  try{return await readWorkspaceFile(p);}catch(e){
    if(e instanceof WorkspaceError&&e.code==='WORKSPACE_FILE_INVALID'){
      const st=await fs.lstat(p.filePath).catch(()=>null);
      return {exists:true,unreadable:e.message,size:st?.size,mtimeMs:st?.mtimeMs};
    }
    throw e;
  }
}
export async function enableWorkspace(c:WorkspaceCtx,code:string,resolve?:'keep-file'|'keep-app',now=Date.now()):Promise<EnableResult>{
  const p=ctxPaths(c);
  const disk=await readForEnable(p);
  const marker=await readMarker(p);
  const decision=decideEnable(disk,marker,c.attemptId,code);
  let finalCode=code,backup:string|null=null,lastHash:string,rawHash:string;
  if(decision.action==='conflict'){
    if(!resolve){
      const readable=!('unreadable' in disk)&&disk.exists;
      return {ok:false,conflict:{reason:decision.reason,size:disk.exists?(disk.size??null):null,mtimeMs:disk.exists?(disk.mtimeMs??null):null,
        ...('unreadable' in disk?{detail:disk.unreadable}:{}),options:readable?['keep-file','keep-app','cancel']:['keep-app','cancel']}};
    }
    if(resolve==='keep-file'){
      if(!disk.exists||'unreadable' in disk)throw invalidFile('Le fichier du disque n’est pas lisible : choisis de garder la version de l’application.');
      finalCode=disk.text;lastHash=disk.hash;rawHash=disk.rawHash;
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
  let bonus:Record<string,string>=Object.create(null);
  try{bonus=await createBonus(dir,bonusFiles(c.exercise,c.mode));}catch(e){throw ioError(e);}
  const owned:Record<string,string>={...(marker?.owned??{}),...bonus,[p.file]:rawHash};
  for(const name of Object.keys(owned))if(!OWNED_NAME.test(name))delete owned[name];
  if(Object.keys(owned).length>MAX_OWNED)throw new WorkspaceError('Trop de fichiers gérés dans le dossier.','WORKSPACE_IO',500);
  await writeMarker(p,markerFor(c,lastHash,owned));
  return {ok:true,code:finalCode,backup};
}

export type SyncResult={changed:boolean;code:string;missing:boolean};
export async function syncWorkspace(c:WorkspaceCtx,currentCode:string):Promise<SyncResult>{
  const p=ctxPaths(c);
  const disk=await readWorkspaceFile(p);
  if(!disk.exists)return {changed:false,code:currentCode,missing:true};
  const changed=disk.hash!==hashText(currentCode);
  const marker=await readMarker(p);
  if(marker&&marker.attemptId===c.attemptId&&marker.userId===c.userId&&(marker.lastHash!==disk.hash||marker.owned[p.file]!==disk.rawHash)){
    // Le marqueur n'est pas surveillé par l'IDE : pas d'écho vers l'éditeur.
    await writeMarker(p,{...marker,lastHash:disk.hash,owned:{...marker.owned,[p.file]:disk.rawHash}}).catch(()=>{});
  }
  return {changed,code:changed?disk.text:currentCode,missing:false};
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
// Ne supprime que les fichiers `owned` inchangés d'une tentative terminée ou
// inconnue, puis le marqueur et le dossier s'ils sont vides (rmdir, jamais rm -r).
export async function cleanupWorkspaces(options:{root:string;isActive:(userId:string,attemptId:string)=>boolean|Promise<boolean>}):Promise<CleanupReport>{
  const report:CleanupReport={scanned:0,removed:[],kept:[]};
  const rel=(full:string)=>path.relative(options.root,full)||'.';
  let realRoot:string;
  try{
    if(!await lstatOrNull(options.root))return report;
    realRoot=await fs.realpath(options.root);
  }catch{return report;}
  const subdirs=async(dir:string)=>{
    const out:string[]=[];
    for(const entry of await fs.readdir(dir).catch(()=>[] as string[])){
      const full=path.join(dir,entry);
      const st=await lstatOrNull(full).catch(()=>null);
      if(st&&st.isDirectory()&&!st.isSymbolicLink())out.push(full);
    }
    return out;
  };
  for(const userDir of await subdirs(realRoot)){
    for(const dir of await subdirs(userDir)){
      if(report.scanned>=MAX_SCANNED_DIRS)return report;
      report.scanned++;
      const marker=await readMarkerIn(dir);
      if(!marker||marker.exerciseId!==path.basename(dir))continue;
      if(await options.isActive(marker.userId,marker.attemptId)){report.kept.push({path:rel(dir),reason:'tentative en cours'});continue;}
      for(const [name,hash] of Object.entries(marker.owned)){
        const full=path.join(dir,name);
        try{
          const st=await lstatOrNull(full);
          if(!st)continue;
          if(!st.isFile()||st.isSymbolicLink()||st.size>OWNED_MAX_BYTES)continue;
          const raw=await readRegular(full,OWNED_MAX_BYTES,'trop volumineux');
          if(raw&&sha256(raw.buf)===hash){await fs.unlink(full);report.removed.push(rel(full));}
        }catch{/* conservé : traité comme fichier restant */}
      }
      const rest=(await fs.readdir(dir).catch(()=>[] as string[])).filter(n=>n!==MARKER_NAME);
      if(rest.length){
        for(const name of rest)report.kept.push({path:rel(path.join(dir,name)),reason:marker.owned[name]?'modifié depuis la dernière synchronisation':'non géré par Ft_Next'});
        continue;
      }
      try{
        await fs.unlink(path.join(dir,MARKER_NAME));
        await fs.rmdir(dir);
        report.removed.push(rel(dir));
        await fs.rmdir(userDir).catch(()=>{});
      }catch{report.kept.push({path:rel(dir),reason:'dossier non vidé'});}
    }
  }
  return report;
}
