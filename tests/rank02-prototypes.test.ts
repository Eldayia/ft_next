import {test} from 'node:test';
import assert from 'node:assert/strict';
import {exerciseById} from '../content/exercises.js';

// Prototypes de l'examen (et non de la Piscine) pour les six sujets corrigés en version 2.
const expected:Record<string,string>={
  ft_atoi:'int ft_atoi(const char *str);',
  ft_range:'int *ft_range(int start, int end);',
  ft_rrange:'int *ft_rrange(int start, int end);',
  ft_split:'char **ft_split(char *str);',
  ft_list_remove_if:'void ft_list_remove_if(t_list **begin_list, void *data_ref, int (*cmp)());',
  sort_int_tab:'void sort_int_tab(int *tab, unsigned int size);'
};

test('les six sujets Rank 02 corrigés suivent le prototype de l’examen en version 2',()=>{
  for(const [id,proto] of Object.entries(expected)){
    const e=exerciseById(id);
    assert.equal(e.prototype.split('\n').at(-1),proto,id);
    assert.ok(e.starter.includes(proto.replace(/;$/,'')),id+': starter');
    assert.equal(e.version,2,id);
  }
});

test('fonctions autorisées élargies pour do_op, pgcd, fprime, add_prime_sum, rev_wstr, rostring',()=>{
  const wanted:Record<string,string[]>={
    do_op:['write','atoi','printf'],
    pgcd:['write','printf','atoi','malloc','free'],
    fprime:['write','printf','atoi'],
    add_prime_sum:['write','exit'],
    rev_wstr:['write','malloc','free'],
    rostring:['write','malloc','free']
  };
  for(const [id,list] of Object.entries(wanted))assert.deepEqual(exerciseById(id).allowedFunctions,list,id);
});
