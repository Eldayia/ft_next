import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {exercises} from '../content/exercises.js';
import {skills} from '../content/skills.js';
import {examPrepAxes,examPrepGroups} from '../content/exam-prep-map.js';
import {piscine} from '../content/packs/piscine.js';

test('carte de préparation : tous les tags sont déclarés et portés par du contenu disponible',()=>{
  const skillIds=new Set(skills.map(skill=>skill.id));
  for(const axis of examPrepAxes){
    assert.ok(axis.skillIds.length>0,axis.id+' doit avoir des tags');
    for(const id of axis.skillIds){
      assert.ok(skillIds.has(id),`${axis.id}: compétence inconnue ${id}`);
      assert.ok(exercises.some(exercise=>exercise.available&&exercise.skills.includes(id)),`${axis.id}: aucun exercice disponible pour ${id}`);
    }
  }
});

test('carte de préparation : exercices et compteurs correspondent exactement aux tags',()=>{
  const learnerSkills=skills.map(skill=>({...skill,attemptCount:skill.id==='strings'?2:0}));
  const groups=examPrepGroups(exercises,learnerSkills);
  assert.deepEqual(groups.map(group=>group.axis.id),examPrepAxes.map(axis=>axis.id));
  for(const group of groups){
    const expected=exercises.filter(exercise=>exercise.available&&exercise.skills.some(id=>group.axis.skillIds.includes(id)));
    assert.deepEqual(group.exercises.map(exercise=>exercise.id),expected.map(exercise=>exercise.id));
    assert.equal(group.exercises.length,expected.length);
    assert.equal(group.practicedSkillCount,group.skillIds.includes('strings')?1:0);
    assert.ok(group.exercises.every(exercise=>exercise.skills.some(id=>group.skillIds.includes(id))));
  }
  const groupedIds=groups.flatMap(group=>group.exercises.map(exercise=>exercise.id));
  const groupedUnique=new Set(groupedIds);
  assert.equal(groupedUnique.size+exercises.filter(exercise=>exercise.available&&!groupedUnique.has(exercise.id)).length,exercises.filter(exercise=>exercise.available).length,'les exercices non classés restent dénombrables et accessibles');
});

test('carte de préparation : les axes Rank 03 regroupent leurs compétences',()=>{
  const byId=new Map(examPrepAxes.map(axis=>[axis.id,axis]));
  for(const id of ['exam.broken_gnl','exam.ft_scanf'])assert.ok(byId.get('stdin-io')?.skillIds.includes(id),id);
  assert.ok(byId.get('backtracking')?.skillIds.includes('exam.permutations'));
});

test('carte de préparation : les sujets de l’examen final de la Piscine sont rattachés à l’axe texte',()=>{
  const byId=new Map(examPrepAxes.map(axis=>[axis.id,axis]));
  for(const id of ['exam.count_alpha','exam.ord_alphlong','exam.str_maxlenoc'])assert.ok(byId.get('text-parsing')?.skillIds.includes(id),id);
});

test('carte de préparation : chaque exercice du pack Piscine est couvert par au moins un axe',()=>{
  const groupedIds=new Set(examPrepGroups(exercises).flatMap(group=>group.exercises.map(exercise=>exercise.id)));
  for(const exercise of piscine.exercises)assert.ok(groupedIds.has(exercise.id),exercise.id+': aucun axe de préparation C ne le couvre');
});

test('workspace accepte les exports Ft_Next et legacy sans condition de prérequis pour les modes',()=>{
  const workspace=readFileSync(new URL('../src/ui/workspace.tsx',import.meta.url),'utf8');
  assert.match(workspace,/isSupportedBackupApp\(app:unknown\)\{return app==='Ft_Next'\|\|app==='next';\}/);
  assert.match(workspace,/isSupportedBackupApp\(data\?\.app\)\|\|!data\.state/);
  assert.doesNotMatch(workspace,/mode!=='free'&&!exercise\.unlocked|mode==='timed_hard'&&!exercise\.hardEligible/);
  assert.match(workspace,/map\(mode=><button key=\{mode\} disabled=\{busy\} onClick=\{\(\)=>start\(exercise,mode\)\}/);
});
