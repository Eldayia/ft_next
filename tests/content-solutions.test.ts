import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {exercises} from '../content/exercises.js';
import {validateRunSpec,compileArgs,linkArgs,forbiddenSymbols,definedLibcSymbols,prototypeNames,judgeCase} from '../src/server/runner-plan.js';

const hasCompiler=spawnSync('cc',['--version']).status===0;

test('chaque solution de référence compile et réussit tous ses tests',{skip:!hasCompiler&&'aucun compilateur cc local'},()=>{
  const root=mkdtempSync(path.join(tmpdir(),'next-content-'));
  try{
    for(const exercise of exercises){
      validateRunSpec(exercise);
      const dir=path.join(root,exercise.id);
      mkdirSync(dir);
      const user=path.join(dir,'user.c'),header=path.join(dir,'prototype.h'),harness=path.join(dir,'harness.c'),program=path.join(dir,'program');
      writeFileSync(user,exercise.solution);
      writeFileSync(header,exercise.prototype+'\n');
      writeFileSync(harness,exercise.harness);
      let result=spawnSync('cc',compileArgs(exercise,header,user,path.join(dir,'user.o')),{encoding:'utf8'});
      assert.equal(result.status,0,exercise.id+': solution non compilable\n'+result.stderr);
      result=spawnSync('nm',['-u',path.join(dir,'user.o')],{encoding:'utf8'});
      assert.equal(result.status,0,exercise.id+': symboles illisibles');
      const forbidden=forbiddenSymbols(result.stdout,exercise.allowedFunctions);
      assert.deepEqual(forbidden,[],exercise.id+': fonctions non autorisées: '+forbidden.join(', '));
      result=spawnSync('nm',['-g','--defined-only',path.join(dir,'user.o')],{encoding:'utf8'});
      assert.equal(result.status,0,exercise.id+': symboles définis illisibles');
      const shadowed=definedLibcSymbols(result.stdout,prototypeNames(exercise.prototype));
      assert.deepEqual(shadowed,[],exercise.id+': symboles de la libc redéfinis: '+shadowed.join(', '));
      result=spawnSync('cc',linkArgs(exercise,path.join(dir,'user.o'),harness,program),{encoding:'utf8'});
      assert.equal(result.status,0,exercise.id+': harness non compilable\n'+result.stderr);
      for(const sample of exercise.testCases){
        const run=spawnSync(program,sample.args,{encoding:'utf8',timeout:2000,maxBuffer:65536,input:sample.stdin??''});
        const verdict=judgeCase(sample,{code:run.status??124,out:run.stdout,err:run.stderr});
        assert.equal(verdict.passed,true,exercise.id+' / '+sample.name+': '+(verdict.error??'stderr inattendu')+' (code '+run.status+')\n'+run.stdout+run.stderr);
      }
    }
  }finally{rmSync(root,{recursive:true,force:true});}
});
