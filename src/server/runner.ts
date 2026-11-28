import {spawn} from 'node:child_process';
import {mkdtemp,writeFile,rm,readFile,chmod} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {root} from './db.js';
import {classify,iso} from '../core/engine.js';
import type {Exercise,Run} from '../core/types.js';
import {podmanArgs} from '../../scripts/podman-target.mjs';
export const sourceHash=(source:string)=>createHash('sha256').update(source).digest('hex');
function command(args:string[],timeout=15000):Promise<{code:number;out:string;err:string}>{return new Promise((resolve,reject)=>{
 const child=spawn('podman',podmanArgs(args),{stdio:['ignore','pipe','pipe']});let out='',err='',overflow=false;const timer=setTimeout(()=>{child.kill('SIGKILL');},timeout);
 child.stdout.on('data',b=>{out+=b.toString();if(out.length>65536){overflow=true;child.kill('SIGKILL');out=out.slice(0,65536);}});child.stderr.on('data',b=>{err+=b.toString();if(err.length>65536){overflow=true;child.kill('SIGKILL');err=err.slice(0,65536);}});
 child.on('error',e=>{clearTimeout(timer);reject(e);});child.on('close',(code,signal)=>{clearTimeout(timer);resolve({code:signal||overflow?124:code??1,out,err});});
 });}
let running=0;
export const runnerBusy=()=>running>0;
export async function runCode(e:Exercise,source:string):Promise<Run>{
 if(running>=2)throw new Error('Le compilateur est occupé. Réessaie dans quelques secondes.');running++;
 const name='next-run-'+randomUUID();let dir='';
 const result:Run={id:randomUUID(),at:iso(),correct:false,category:null,compileOutput:'',cases:[]};
 try{
 dir=await mkdtemp(path.join(root,'.local/run-'));await chmod(dir,0o755);await writeFile(path.join(dir,'user.c'),source);await writeFile(path.join(dir,'prototype.h'),e.prototype+'\n');await writeFile(path.join(dir,'harness.c'),e.harness);
 const image=(await readFile(path.join(root,'.local/runner-image'),'utf8')).trim();
 const start=await command(['run','-d','--rm','--name',name,'--network=none','--read-only','--cap-drop=ALL','--security-opt=no-new-privileges','--security-opt',`seccomp=${path.join(root,'scripts/seccomp-runner.json')}`,'--pids-limit=32','--cpus=.75','--memory=192m','--memory-swap=192m','--ulimit','nofile=64:64','--ulimit','fsize=4194304:4194304','--user=1000:1000','--tmpfs','/work:rw,exec,size=32m,mode=1777','--tmpfs','/tmp:rw,noexec,size=8m,mode=1777','-v',`${dir}:/input:${process.platform==='win32'?'ro':'ro,Z'}`,image,'sleep','60']);
 if(start.code!==0)throw new Error('Runner indisponible : '+start.err.slice(0,300));
 const compile=await command(['exec',name,'timeout','12','cc','-Wall','-Wextra','-Werror','-fno-builtin','-std=c11','-include','/input/prototype.h','-c','/input/user.c','-o','/work/user.o']);
 if(compile.code!==0){result.category=compile.code===124?'timeout':classify(compile.err,compile.code,'','');result.compileOutput=compile.err||'La compilation a dépassé son délai.';return result;}
 const symbols=await command(['exec',name,'nm','-u','/work/user.o']);if(symbols.code!==0)throw new Error('Vérification des fonctions indisponible.');
 const forbidden=symbols.out.split('\n').map(s=>s.trim().split(/\s+/).at(-1)??'').filter(s=>s&&!e.allowedFunctions.includes(s)&&!['__stack_chk_fail','__stack_chk_guard','_GLOBAL_OFFSET_TABLE_'].includes(s));
 if(forbidden.length){result.category='forbidden_function';result.compileOutput='Fonctions non autorisées : '+forbidden.join(', ');return result;}
 const link=await command(['exec',name,'timeout','12','cc','-Wall','-Wextra','-Werror','/work/user.o',...(e.harness?['/input/harness.c']:[]),'-o','/work/program']);if(link.code!==0){result.category='compile_error';result.compileOutput=link.err;return result;}
 for(const t of e.testCases){const r=await command(['exec',name,'timeout','--signal=KILL','2','/work/program',...t.args],4000);const category=classify('',r.code,r.out,t.expected,t.hidden);const passed=category===null&&r.err==='';result.cases.push({name:t.name,hidden:t.hidden,passed,expected:t.expected,actual:r.out,stderr:r.err,exitCode:r.code,error:category??(r.err?'runtime_error':undefined)});if(!passed&&!result.category)result.category=category??'runtime_error';if(r.code===124||r.code===137)break;}
 result.correct=result.cases.length===e.testCases.length&&result.cases.every(t=>t.passed);return result;
 }finally{await command(['rm','-f','--time','0',name],5000).catch(()=>{});if(dir)await rm(dir,{recursive:true,force:true});running--;}
}
