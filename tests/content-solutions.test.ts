import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {exercises} from '../content/exercises.js';

const hasCompiler=spawnSync('cc',['--version']).status===0;

test('chaque solution de référence compile et réussit tous ses tests',{skip:!hasCompiler&&'aucun compilateur cc local'},()=>{
  const root=mkdtempSync(path.join(tmpdir(),'next-content-'));
  try{
    for(const exercise of exercises){
      const dir=path.join(root,exercise.id);
      mkdirSync(dir);
      const user=path.join(dir,'user.c'),header=path.join(dir,'prototype.h'),harness=path.join(dir,'harness.c'),program=path.join(dir,'program');
      writeFileSync(user,exercise.solution);
      writeFileSync(header,exercise.prototype+'\n');
      writeFileSync(harness,exercise.harness);
      let result=spawnSync('cc',['-Wall','-Wextra','-Werror','-fno-builtin','-std=c11','-include',header,'-c',user,'-o',path.join(dir,'user.o')],{encoding:'utf8'});
      assert.equal(result.status,0,exercise.id+': solution non compilable\n'+result.stderr);
      result=spawnSync('nm',['-u',path.join(dir,'user.o')],{encoding:'utf8'});
      assert.equal(result.status,0,exercise.id+': symboles illisibles');
      const forbidden=result.stdout.split('\n').map(line=>line.trim().split(/\s+/).at(-1)??'').filter(name=>name&&!exercise.allowedFunctions.includes(name)&&!['__stack_chk_fail','__stack_chk_guard','_GLOBAL_OFFSET_TABLE_'].includes(name));
      assert.deepEqual(forbidden,[],exercise.id+': fonctions non autorisées: '+forbidden.join(', '));
      result=spawnSync('cc',['-Wall','-Wextra','-Werror',path.join(dir,'user.o'),...(exercise.harness?[harness]:[]),'-o',program],{encoding:'utf8'});
      assert.equal(result.status,0,exercise.id+': harness non compilable\n'+result.stderr);
      for(const sample of exercise.testCases){
        result=spawnSync(program,sample.args,{encoding:'utf8',timeout:2000,maxBuffer:65536});
        assert.equal(result.status,0,exercise.id+' / '+sample.name+': code de sortie '+result.status+'\n'+result.stderr);
        assert.equal(result.stdout,sample.expected,exercise.id+' / '+sample.name);
        assert.equal(result.stderr,'',exercise.id+' / '+sample.name+': stderr inattendu');
      }
    }
  }finally{rmSync(root,{recursive:true,force:true});}
});
