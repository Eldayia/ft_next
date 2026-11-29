import {test} from 'node:test';
import assert from 'node:assert/strict';
import {exercises} from '../content/exercises.js';
import {packExercises} from '../content/packs/index.js';
import {missingPrerequisites,seed,startAttempt,unlocked} from '../src/core/engine.js';

const modes=['free','timed_normal','timed_hard'] as const;
const now=Date.parse('2026-01-01T12:00:00Z');

test('les starters de tous les exercices disponibles (catalogue et packs) se lancent dans les trois modes sans historique',()=>{
  const available=exercises.filter(exercise=>exercise.available);
  assert.equal(available.length,76+packExercises.filter(e=>e.available).length);
  for(const exercise of available){
    for(const mode of modes){
      const state=seed(now);
      assert.ok(missingPrerequisites(state,exercise).length>0||unlocked(state,exercise),exercise.id);
      const attempt=startAttempt(state,exercise,mode,null,now);
      assert.equal(attempt.exerciseId,exercise.id,exercise.id+' '+mode);
      assert.equal(attempt.code,exercise.starter,exercise.id+' '+mode);
      assert.equal(attempt.mode,mode,exercise.id);
    }
  }
});

test('les prérequis sont consultables mais ne verrouillent pas l’accès; simulation reste disponible',()=>{
  const state=seed(now);
  const exercise=exercises.find(item=>item.available&&missingPrerequisites(state,item).length>0);
  assert.ok(exercise,'le catalogue doit contenir un exercice avec prérequis non maîtrisés à l’état neuf');
  assert.equal(unlocked(state,exercise!),true);
  for(const mode of modes)assert.doesNotThrow(()=>startAttempt(seed(now),exercise!,mode,null,now),mode);
  const simulation=startAttempt(state,exercise!,'simulation','simulation-test',now);
  assert.equal(simulation.mode,'simulation');
  assert.equal(simulation.sessionId,'simulation-test');
});

test('les exercices réellement indisponibles restent refusés explicitement',()=>{
  const unavailable={...exercises[0],available:false};
  assert.throws(()=>startAttempt(seed(now),unavailable,'free'),/pas encore disponible/);
});
