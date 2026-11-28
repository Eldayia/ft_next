import {test} from 'node:test';
import assert from 'node:assert/strict';
import {exercises} from '../content/exercises.js';
import {baseExamPlacements,placementsFor,exerciseKind} from '../content/exam-placements.js';
import {packExercises} from '../content/packs/index.js';

const SAFE=/^[a-z0-9_]{1,64}(\.c)?$/;

test('chacun des 76 exercices de base a au moins un placement explicite',()=>{
  const packIds=new Set(packExercises.map(e=>e.id));
  const base=exercises.filter(e=>!packIds.has(e.id));
  assert.equal(base.length,76);
  for(const e of base)assert.ok((baseExamPlacements[e.id]??[]).length>0,'sans placement: '+e.id);
  for(const id of Object.keys(baseExamPlacements))assert.ok(base.some(e=>e.id===id),'placement orphelin: '+id);
});

test('les placements sont valides et exposés sur les exercices',()=>{
  for(const e of exercises){
    assert.deepEqual(e.exam,placementsFor(e.id),e.id);
    assert.ok(e.exam&&e.exam.length>0,e.id);
    for(const p of e.exam)assert.ok(Number.isInteger(p.level)&&p.level>=1&&['current','legacy'].includes(p.pool),e.id);
    assert.equal(e.kind,exerciseKind(e),e.id);
  }
  assert.equal(exerciseKind({prototype:'int main(int argc, char **argv);'}),'program');
  assert.equal(exerciseKind({prototype:'int ft_strlen(char *str);'}),'function');
});

test('ids et fichiers attendus sont sûrs pour le runner',()=>{
  for(const e of exercises){
    assert.match(e.id,SAFE,e.id);
    for(const f of e.expectedFiles)assert.match(f,SAFE,e.id+' '+f);
  }
});

test('Rank 03 (lot C1) : placements des sujets réalisables avec le runner actuel',()=>{
  const expected:Record<string,number>={broken_gnl:1,ft_scanf:1,permutations:2};
  for(const [id,level] of Object.entries(expected)){
    const e=exercises.find(item=>item.id===id);
    assert.ok(e,id);
    assert.deepEqual(e.exam,[{track:'rank03',level,pool:'current'}],id);
  }
  for(const id of ['ft_printf','get_next_line'])assert.ok(!exercises.some(e=>e.id===id),id+' est un projet du cursus, pas un sujet d’examen');
});
