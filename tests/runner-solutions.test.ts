import {test} from 'node:test';
import assert from 'node:assert/strict';
import {exercises} from '../content/exercises.js';
import {runCode} from '../src/server/runner.js';

const enabled=process.env.NEXT_RUNNER_FULL==='1';

test('runner : toutes les solutions de référence réussissent', {skip:enabled?false:'opt-in coûteux : définir NEXT_RUNNER_FULL=1'}, async()=>{
  const failures:string[]=[];
  for(const exercise of exercises.filter(item=>item.available)){
    const result=await runCode(exercise,exercise.solution);
    if(!result.correct) failures.push(`${exercise.id}: ${result.category??'résultat incorrect'}${result.compileOutput?` — ${result.compileOutput.slice(0,300)}`:''}`);
  }
  assert.deepEqual(failures,[],`Solutions de référence en échec:\n${failures.join('\n')}`);
});
