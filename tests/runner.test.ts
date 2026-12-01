import {test} from 'node:test';import assert from 'node:assert/strict';
import {runCode,containerLifetime,runnerDeps} from '../src/server/runner.js';import {exerciseById} from '../content/exercises.js';
import {forbiddenSymbols,definedLibcSymbols,judgeCase} from '../src/server/runner-plan.js';import type {Exercise,TestCase} from '../src/core/types.js';
test('runner isolé : réussite, sortie erronée, erreur de compilation, timeout, fonction interdite',async()=>{
 const e=exerciseById('ft_putchar');assert.equal((await runCode(e,e.solution)).correct,true);
 assert.equal((await runCode(e,'void ft_putchar(char c){(void)c;}')).category,'wrong_output');
 assert.equal((await runCode(e,'void ft_putchar(char c){ erreur }')).category,'compile_error');
 assert.equal((await runCode(e,'void ft_putchar(char c){(void)c;while(1){}}')).category,'timeout');
 assert.equal((await runCode(e,'#include <stdlib.h>\nvoid ft_putchar(char c){(void)c;exit(0);}')).category,'forbidden_function');
});

const program=(over:Partial<Exercise>):Exercise=>({...exerciseById('ft_putchar'),id:'test_program',kind:'program',prototype:'',harness:'',allowedFunctions:['read','write','printf','sqrt','puts','fprintf','stderr'],testCases:[],...over});
const tc=(over:Partial<TestCase>):TestCase=>({name:'t',args:[],expected:'',hidden:false,...over});

test('runner v2 : stdin par cas',async()=>{
 const e=program({testCases:[tc({stdin:'abc',expected:'cba\n'})]});
 const src='#include <unistd.h>\nint main(void){char b[16];long n=read(0,b,16);for(long i=n-1;i>=0;i--)write(1,&b[i],1);write(1,"\\n",1);return 0;}';
 assert.equal((await runCode(e,src)).correct,true);
});
test('runner v2 : code de sortie attendu, stderr any/exacte/vide, tri des lignes, -lm',async()=>{
 const exit1='#include <stdio.h>\nint main(void){printf("x\\n");fprintf(stderr,"oops\\n");return 1;}';
 const ok=async(t:Partial<TestCase>,src=exit1)=>(await runCode(program({testCases:[tc({expected:'x\n',...t})]}),src)).correct;
 assert.equal(await ok({exitCode:1,stderr:'any'}),true);
 assert.equal(await ok({exitCode:1,stderr:'oops\n'}),true);
 assert.equal(await ok({exitCode:1,stderr:'autre\n'}),false);
 assert.equal(await ok({exitCode:1}),false);
 assert.equal(await ok({stderr:'any'}),false);
 const order='#include <stdio.h>\nint main(void){printf("b\\na\\n");return 0;}';
 assert.equal(await ok({expected:'a\nb\n'},order),false);
 assert.equal(await ok({expected:'a\nb\n',compare:'sorted-lines'},order),true);
 const math='#include <math.h>\n#include <stdio.h>\nint main(void){printf("%d\\n",(int)sqrt(16.0));return 0;}';
 const m=program({linkFlags:['-lm'],testCases:[tc({expected:'4\n'})]});
 assert.equal((await runCode(m,math)).correct,true);
});
test('runner v2 : defines et wrap de malloc',async()=>{
 const src='#include <stdlib.h>\n#include <stdio.h>\nint main(void){void*p=malloc(1);printf("%d %d\\n",BUFFER_SIZE,p==NULL);return 0;}';
 const e=program({allowedFunctions:['malloc','printf'],defines:{BUFFER_SIZE:'42'},testCases:[tc({expected:'42 1\n'})]});
 assert.equal((await runCode(e,src)).correct,false);
 const h='#include <stdlib.h>\nvoid *__wrap_malloc(size_t n){(void)n;return NULL;}';
 assert.equal((await runCode({...e,harness:h,linkFlags:['-Wl,--wrap=malloc']},src)).correct,true);
});
test('runner v2 : flags et defines hors liste blanche refusés',async()=>{
 await assert.rejects(runCode(program({linkFlags:['-Wl,-rpath,/']}),'int main(void){return 0;}'),/linkFlag/);
 await assert.rejects(runCode(program({defines:{'X;rm':'1'}}),'int main(void){return 0;}'),/define/);
});
test('runner : un symbole de la libc défini par user.o est refusé',async()=>{
 const e=exerciseById('ft_putchar');
 const r=await runCode(e,'#include <unistd.h>\nssize_t write(int fd,const void*b,size_t n){(void)fd;(void)b;return (ssize_t)n;}\nvoid ft_putchar(char c){(void)c;}');
 assert.equal(r.category,'forbidden_function');assert.match(r.compileOutput,/write/);
 assert.deepEqual(definedLibcSymbols('0000 T dup2\n0000 T helper\n0000 T ft_putchar\n         U write\n',['ft_putchar']),['dup2']);
});
test('runner-plan : alias de symboles et verdicts',()=>{
 assert.deepEqual(forbiddenSymbols('U __errno_location\nU __isoc23_fscanf\nU __ctype_b_loc\nU malloc@GLIBC_2.2.5\nU system\n',['errno','fscanf','isspace','malloc']),['system']);
 assert.equal(judgeCase(tc({}),{code:0,out:'',err:'e'}).passed,false);
});
test('durée de vie du conteneur : marge fixe + marge par cas, bornée',()=>{
 assert.equal(containerLifetime(0),120);
 assert.equal(containerLifetime(4),144);
 assert.equal(containerLifetime(64),504);
 assert.equal(containerLifetime(1000),600);
});
test('runner réel : aucun seccomp maison, durée de vie bornée, timeout --kill-after=3',async()=>{
 const e=exerciseById('ft_putchar');
 const real=runnerDeps.podman;const runs:string[][]=[];const execs:string[][]=[];
 runnerDeps.podman=(args:string[],timeout?:number,stdin?:string)=>{
  if(args[0]==='run')runs.push(args);if(args[0]==='exec')execs.push(args);
  return real(args,timeout,stdin);
 };
 try{
  const r=await runCode(e,e.solution);
  assert.equal(r.correct,true);
  const run=runs.at(-1)!;
  assert.ok(!run.some(a=>/seccomp/i.test(a)),'un profil seccomp maison est encore passé au conteneur');
  assert.ok(run.includes('--security-opt')&&run.includes('no-new-privileges'));
  assert.equal(run.at(-2),'sleep');
  assert.equal(run.at(-1),String(containerLifetime(e.testCases.length)));
  const compile=execs.find(a=>a.includes('cc')&&a.includes('/work/user.o'))!;
  assert.deepEqual(compile.slice(2,5),['timeout','--kill-after=3','12']);
  const link=execs.find(a=>a.includes('cc')&&a.includes('/work/program'))!;
  assert.deepEqual(link.slice(2,5),['timeout','--kill-after=3','12']);
  assert.ok(execs.some(a=>a.includes('--signal=KILL')),'le SIGKILL par cas doit rester');
 }finally{runnerDeps.podman=real;}
});
