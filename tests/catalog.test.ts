import {test} from 'node:test';
import assert from 'node:assert/strict';

import {publicExamBank,PUBLIC_EXAM_BANK_COUNT} from '../content/public-exam-bank.js';
import {exercises} from '../content/exercises.js';
import {skills} from '../content/skills.js';
import {lessons,lessonForSkills} from '../content/lessons.js';
import {ensureSkillState,seed} from '../src/core/engine.js';

test('cartographie publique : 72 références uniques présentes dans Next',()=>{
  assert.equal(publicExamBank.length,PUBLIC_EXAM_BANK_COUNT);
  assert.equal(new Set(publicExamBank.map(x=>x.id)).size,PUBLIC_EXAM_BANK_COUNT);
  const ids=new Set(exercises.map(x=>x.id));
  for(const item of publicExamBank)assert.ok(ids.has(item.id),'manquant: '+item.id);
});

test('catalogue : ids uniques et références de compétences résolues',()=>{
  assert.equal(new Set(exercises.map(x=>x.id)).size,exercises.length);
  const skillIds=new Set(skills.map(x=>x.id));
  for(const exercise of exercises){
    assert.ok(exercise.skills.length>0,exercise.id+': aucune compétence');
    assert.ok(exercise.testCases.some(t=>t.hidden),exercise.id+': aucun test caché');
    for(const id of exercise.skills)assert.ok(skillIds.has(id),exercise.id+': skill '+id);
    for(const id of exercise.prerequisites)assert.ok(skillIds.has(id),exercise.id+': prerequisite '+id);
  }
});

test('migration douce : un ancien LearnerState reçoit les nouvelles compétences',()=>{
  const state=seed();
  const added=skills.find(x=>x.id.startsWith('exam.'));
  assert.ok(added);
  delete state.mastery[added.id];
  delete state.memory[added.id];
  ensureSkillState(state);
  assert.ok(state.mastery[added.id]);
  assert.ok(state.memory[added.id]);
});

test('tous les exercices sont implémentés et activés',()=>{
  for(const exercise of exercises){
    assert.equal(exercise.available,true,exercise.id+' doit être disponible');
    assert.ok(exercise.statement.length>20,exercise.id+': énoncé incomplet');
    assert.ok(exercise.kind==='program'||exercise.prototype.length>0,exercise.id+': prototype manquant');
    assert.ok(exercise.starter.length>0,exercise.id+': starter manquant');
    assert.ok(exercise.testCases.length>0,exercise.id+': tests manquants');
    assert.ok(exercise.testCases.some(x=>!x.hidden),exercise.id+': aucun test visible');
    assert.ok(exercise.hints.length>=4,exercise.id+': indices incomplets');
    assert.ok(exercise.solution.length>0,exercise.id+': solution manquante');
  }
});

test('leçons : références résolues et chaque exercice couvert',()=>{
  assert.equal(new Set(lessons.map(l=>l.id)).size,lessons.length);
  const covered=new Set(lessons.flatMap(l=>l.skillIds));
  for(const skill of skills)assert.ok(covered.has(skill.id),'compétence sans leçon : '+skill.id);
  const skillIds=new Set(skills.map(x=>x.id)),exerciseIds=new Set(exercises.map(x=>x.id));
  for(const lesson of lessons){
    assert.ok(exerciseIds.has(lesson.exerciseId),lesson.id+': exercice '+lesson.exerciseId);
    for(const id of [...lesson.skillIds,...lesson.prerequisites])assert.ok(skillIds.has(id),lesson.id+': skill '+id);
    assert.ok(lesson.sections.length>=3,lesson.id+': trop peu de sections');
    for(const section of lesson.sections){
      assert.equal(section.code.split('\n').length,section.lineExplanations.length,lesson.id+' / '+section.title);
      assert.ok(section.lineExplanations.every(l=>l.text.trim()),lesson.id+' / '+section.title+': ligne sans explication');
    }
  }
  for(const exercise of exercises)
    assert.ok(lessonForSkills(exercise.skills),exercise.id+': aucune leçon');
  for(const [exercise,lesson] of [['ft_putnbr','numbers'],['ft_strcpy','strings'],['args','arguments'],['ft_swap','pointers'],['rot_13','char-transform'],['ft_list_size','lists'],['tsp','backtracking']])
    assert.equal(lessonForSkills(exercises.find(e=>e.id===exercise)!.skills)?.id,lesson,exercise);
});
