import {spawn} from 'node:child_process';
import {mkdtemp,writeFile,rm,readFile,chmod,mkdir,stat} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {root} from './paths.js';
import {classify,iso} from '../core/engine.js';
import {validateRunSpec,compileArgs,linkArgs,forbiddenSymbols,definedLibcSymbols,prototypeNames,judgeCase,caseExecArgs} from './runner-plan.js';
import type {Exercise,Run} from '../core/types.js';
import {podmanArgs,resolvePodmanTarget,usesPodmanMachine} from '../../scripts/podman-target.mjs';
export const sourceHash=(source:string)=>createHash('sha256').update(source).digest('hex');
/** Le runner conteneurisé est indisponible : aucune exécution C sur l'hôte n'est tentée en repli. */
export class RunnerUnavailableError extends Error{
 readonly status=503;
 readonly code='RUNNER_UNAVAILABLE';
 constructor(message:string){super(message);this.name='RunnerUnavailableError';}
}
function command(args:string[],timeout=15000,stdin?:string):Promise<{code:number;out:string;err:string}>{return new Promise((resolve,reject)=>{
 const child=spawn('podman',podmanArgs(args),{stdio:['pipe','pipe','pipe']});let out='',err='',overflow=false;const timer=setTimeout(()=>{child.kill('SIGKILL');},timeout);
 child.stdin.on('error',()=>{});child.stdin.end(stdin);
 child.stdout.on('data',b=>{out+=b.toString();if(out.length>65536){overflow=true;child.kill('SIGKILL');out=out.slice(0,65536);}});child.stderr.on('data',b=>{err+=b.toString();if(err.length>65536){overflow=true;child.kill('SIGKILL');err=err.slice(0,65536);}});
 child.on('error',e=>{clearTimeout(timer);reject(e);});child.on('close',(code,signal)=>{clearTimeout(timer);resolve({code:signal||overflow?124:code??1,out,err});});
 });}
// Dépendances injectables au niveau du module (tests/intégrateurs) ; jamais
// sélectionnées depuis une requête HTTP ni depuis l'environnement.
export const runnerDeps:{
 root:string;
 probe:()=>{connection?:string};
 podman:(args:string[],timeout?:number,stdin?:string)=>Promise<{code:number;out:string;err:string}>;
}={root,probe:()=>resolvePodmanTarget(),podman:command};
// Tag d'image et référence .local/runner-image : identifiants persistants depuis
// la release suivant 0.1.1 ; ne plus les renommer sans migration.
const RUNNER_IMAGE='localhost/ft-next-runner:1';
const containerfile=()=>path.join(runnerDeps.root,'scripts','Containerfile.runner');
const imageRefFile=()=>path.join(runnerDeps.root,'.local','runner-image');
const reason=(e:unknown)=>e instanceof Error?e.message:String(e);
const unavailable=(e:unknown,context:string)=>new RunnerUnavailableError(`Runner indisponible : ${context}${reason(e)?` (${reason(e).slice(0,160)})`:''}.`);
/** Durée de vie bornée du conteneur (s) : marge fixe de démarrage (compilations
 *  et vérifications nm plafonnées à 15 s) plus une marge par cas, plafonnée. */
export const containerLifetime=(caseCount:number)=>Math.min(600,120+6*caseCount);
let cachedImage:string|null=null;
let initTask:Promise<string>|null=null;
let running=0;
export const runnerBusy=()=>running>0||initTask!==null;
/** Réinitialise l'état d'initialisation paresseuse ; tests uniquement. */
export const __resetRunnerForTests=()=>{cachedImage=null;initTask=null;};
function ensureRunner():Promise<string>{
 if(cachedImage!==null)return Promise.resolve(cachedImage);
 // Une seule initialisation à la fois ; un échec libère la place pour une nouvelle tentative propre.
 initTask??=initializeRunner().then(image=>{initTask=null;cachedImage=image;return image;},error=>{initTask=null;throw error;});
 return initTask;
}
async function initializeRunner():Promise<string>{
 // Validation paresseuse du moteur local (Linux) ou de la machine locale
 // (Windows/macOS), exactement comme l'ancien services.ts au démarrage :
 // jamais de connexion non prouvée, mais jamais de blocage au démarrage.
 let target:{connection?:string};
 try{target=runnerDeps.probe();}catch(e){throw unavailable(e,'Podman local absent ou non validé');}
 if(target.connection)process.env.FT_NEXT_PODMAN_CONNECTION=target.connection;
 else delete process.env.FT_NEXT_PODMAN_CONNECTION;
 await mkdir(path.join(runnerDeps.root,'.local'),{recursive:true,mode:0o700});
 // Même règle de reconstruction que l'ancien services.ts : référence absente,
 // Containerfile plus récent ou image manquante -> reconstruire, sinon réutiliser.
 let rebuild=false;
 try{rebuild=!existsSync(imageRefFile())||(await stat(imageRefFile())).mtimeMs<(await stat(containerfile())).mtimeMs;}catch{rebuild=true;}
 if(!rebuild){const exists=await runnerDeps.podman(['image','exists',RUNNER_IMAGE],15000).catch(e=>{throw unavailable(e,'vérification de l’image impossible');});rebuild=exists.code!==0;}
 if(rebuild){
  const built=await runnerDeps.podman(['build','-t',RUNNER_IMAGE,'-f',containerfile(),path.join(runnerDeps.root,'scripts')],300000).catch(e=>{throw unavailable(e,'construction de l’image impossible');});
  if(built.code!==0)throw new RunnerUnavailableError(`Runner indisponible : la construction de l’image a échoué (${built.err.slice(0,200)}).`);
  await writeFile(imageRefFile(),RUNNER_IMAGE+'\n',{mode:0o600});
 }
 const image=(await readFile(imageRefFile(),'utf8')).trim();
 if(!image)throw new RunnerUnavailableError('Runner indisponible : référence d’image vide.');
 return image;
}
export async function runCode(e:Exercise,source:string):Promise<Run>{
 if(running>=2)throw new Error('Le compilateur est occupé. Réessaie dans quelques secondes.');running++;
 const name='next-run-'+randomUUID();let dir='';let started=false;
 const result:Run={id:randomUUID(),at:iso(),correct:false,category:null,compileOutput:'',cases:[]};
 try{
 validateRunSpec(e);
 // Validation paresseuse AVANT tout espace de travail : une indisponibilité
 // (sonde, build) n'écrit rien sur le disque, même sous umask 077.
 const image=await ensureRunner();
 dir=await mkdtemp(path.join(runnerDeps.root,'.local/run-'));await chmod(dir,0o755);
 // writeFile est filtré par l'umask : chmod explicites pour que l'entrée reste
 // lisible par le conteneur (uid 1000) même sous umask 077, et en lecture seule côté hôte.
 await writeFile(path.join(dir,'user.c'),source);await chmod(path.join(dir,'user.c'),0o644);
 await writeFile(path.join(dir,'prototype.h'),e.prototype+'\n');await chmod(path.join(dir,'prototype.h'),0o644);
 await writeFile(path.join(dir,'harness.c'),e.harness);await chmod(path.join(dir,'harness.c'),0o644);
 // Seccomp : profil par défaut maintenu de Podman (liste d'autorisations), pas de profil maison.
 const start=await runnerDeps.podman(['run','-d','--rm','--name',name,'--network=none','--read-only','--cap-drop=ALL','--security-opt','no-new-privileges','--pids-limit=32','--cpus=.75','--memory=192m','--memory-swap=192m','--ulimit','nofile=64:64','--ulimit','fsize=4194304:4194304','--user=1000:1000','--tmpfs','/work:rw,exec,size=32m,mode=1777','--tmpfs','/tmp:rw,noexec,size=8m,mode=1777','-v',`${dir}:/input:${usesPodmanMachine()?'ro':'ro,Z'}`,image,'sleep',String(containerLifetime(e.testCases.length))]).catch(err=>{throw unavailable(err,'conteneur impossible à lancer')});
 // Le nettoyage ne s'impose que si un démarrage a réellement été tenté : une
 // indisponibilité en amont (sonde, build) n'invoque jamais Podman.
 started=true;
 if(start.code!==0)throw new RunnerUnavailableError('Runner indisponible : '+start.err.slice(0,300));
 const compile=await runnerDeps.podman(['exec',name,'timeout','--kill-after=3','12','cc',...compileArgs(e,'/input/prototype.h','/input/user.c','/work/user.o')]);
 if(compile.code!==0){result.category=compile.code===124?'timeout':classify(compile.err,compile.code,'','');result.compileOutput=compile.err||'La compilation a dépassé son délai.';return result;}
 const symbols=await runnerDeps.podman(['exec',name,'nm','-u','/work/user.o']);if(symbols.code!==0)throw new Error('Vérification des fonctions indisponible.');
 const defined=await runnerDeps.podman(['exec',name,'nm','-g','--defined-only','/work/user.o']);if(defined.code!==0)throw new Error('Vérification des fonctions indisponible.');
 const forbidden=[...forbiddenSymbols(symbols.out,e.allowedFunctions),...definedLibcSymbols(defined.out,prototypeNames(e.prototype))];
 if(forbidden.length){result.category='forbidden_function';result.compileOutput='Fonctions non autorisées : '+forbidden.join(', ');return result;}
 const link=await runnerDeps.podman(['exec',name,'timeout','--kill-after=3','12','cc',...linkArgs(e,'/work/user.o','/input/harness.c','/work/program')]);if(link.code!==0){result.category='compile_error';result.compileOutput=link.err;return result;}
 for(const t of e.testCases){const r=await runnerDeps.podman(caseExecArgs(name,t),4000,t.stdin);const v=judgeCase(t,r);result.cases.push({name:t.name,hidden:t.hidden,passed:v.passed,expected:t.expected,actual:r.out,stderr:r.err,exitCode:r.code,error:v.error});if(!v.passed&&!result.category)result.category=v.category??'runtime_error';if(r.code===124||r.code===137)break;}
 result.correct=result.cases.length===e.testCases.length&&result.cases.every(t=>t.passed);return result;
 }finally{if(started)await runnerDeps.podman(['rm','-f','--time','0',name],5000).catch(()=>{});if(dir)await rm(dir,{recursive:true,force:true});running--;}
}
