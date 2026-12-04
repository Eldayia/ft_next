import {test} from 'node:test';
import assert from 'node:assert/strict';
import {exercises} from '../content/exercises.js';
import {baseExamPlacements,placementsFor,exerciseKind} from '../content/exam-placements.js';
import {lessonForSkills} from '../content/lessons.js';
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
  const expected:Record<string,number>={broken_gnl:1,ft_scanf:1,permutations:2,filter:1,n_queens:2,powerset:2,rip:2,tsp:2};
  for(const [id,level] of Object.entries(expected)){
    const e=exercises.find(item=>item.id===id);
    assert.ok(e,id);
    assert.deepEqual(e.exam,[{track:'rank03',level,pool:'current'}],id);
  }
  for(const id of ['ft_printf','get_next_line'])assert.ok(!exercises.some(e=>e.id===id),id+' est un projet du cursus, pas un sujet d’examen');
});

test('Rank 02 : les 57 sujets du pool actuel ont un placement rank02 current au bon niveau',()=>{
  const levels:Record<number,string[]>={
    1:['first_word','fizzbuzz','ft_putstr','ft_strcpy','ft_strlen','ft_swap','repeat_alpha','rev_print','rot_13','rotone','search_and_replace','ulstr'],
    2:['alpha_mirror','camel_to_snake','do_op','ft_atoi','ft_strcmp','ft_strcspn','ft_strdup','ft_strpbrk','ft_strrev','ft_strspn','inter','is_power_of_2','last_word','max','print_bits','reverse_bits','snake_to_camel','swap_bits','union','wdmatch'],
    3:['add_prime_sum','epur_str','expand_str','ft_atoi_base','ft_list_size','ft_range','ft_rrange','hidenp','lcm','paramsum','pgcd','print_hex','rstr_capitalizer','str_capitalizer','tab_mult'],
    4:['flood_fill','fprime','ft_itoa','ft_list_foreach','ft_list_remove_if','ft_split','rev_wstr','rostring','sort_int_tab','sort_list']
  };
  const all=Object.values(levels).flat();
  assert.equal(all.length,57);
  assert.equal(new Set(all).size,57);
  for(const [level,ids] of Object.entries(levels))for(const id of ids){
    const e=exercises.find(item=>item.id===id);
    assert.ok(e,'sujet Rank 02 manquant : '+id);
    assert.ok(e.exam?.some(p=>p.track==='rank02'&&p.pool==='current'&&p.level===Number(level)),id+' : niveau '+level);
  }
  const current=exercises.filter(e=>e.exam?.some(p=>p.track==='rank02'&&p.pool==='current'));
  assert.deepEqual(current.map(e=>e.id).sort(),[...all].sort());
});

test('Piscine : 56 sujets sur 4 niveaux, dont 42 partagés avec le Rank 02 sans perdre leur placement',()=>{
  // Sujets propres à la Piscine dans le pack content/packs/piscine.ts : placement unique, rien côté Rank 02.
  const own=new Set(['count_alpha','ord_alphlong','str_maxlenoc']);
  const levels:Record<number,string[]>={
    1:['aff_a','ft_countdown','hello','maff_alpha','aff_first_param','aff_last_param','maff_revalpha','only_a','only_z','aff_z','ft_print_numbers'],
    2:['first_word','fizzbuzz','ft_putstr','ft_strcpy','ft_strlen','ft_swap','repeat_alpha','rev_print','rot_13','rotone','search_and_replace','ulstr'],
    3:['alpha_mirror','count_alpha','do_op','ft_atoi','ft_strcmp','ft_strdup','ft_strrev','inter','is_power_of_2','last_word','max','ord_alphlong','print_bits','reverse_bits','str_maxlenoc','swap_bits','union','wdmatch'],
    4:['add_prime_sum','epur_str','expand_str','ft_atoi_base','ft_list_size','ft_range','ft_rrange','hidenp','lcm','paramsum','pgcd','print_hex','rstr_capitalizer','str_capitalizer','tab_mult']
  };
  const all=Object.values(levels).flat();
  assert.equal(all.length,56);
  assert.equal(new Set(all).size,56);
  // Niveau 1 et pack : sujets propres à la Piscine. Niveaux 2 à 4 : le placement Rank 02 reste en tête, un niveau en dessous.
  for(const [level,ids] of Object.entries(levels))for(const id of ids){
    const e=exercises.find(item=>item.id===id);
    assert.ok(e,'sujet Piscine manquant : '+id);
    assert.deepEqual(e.exam,level==='1'||own.has(id)?[{track:'piscine',level:Number(level),pool:'current'}]:[{track:'rank02',level:Number(level)-1,pool:'current'},{track:'piscine',level:Number(level),pool:'current'}],id);
  }
  // Aucun autre sujet en Piscine, un seul niveau par sujet, rien au-delà du niveau 4.
  const byLevel:Record<number,string[]>={};
  for(const e of exercises)for(const p of e.exam??[])if(p.track==='piscine')(byLevel[p.level]??=[]).push(e.id);
  assert.deepEqual(Object.keys(byLevel),['1','2','3','4']);
  for(const [level,ids] of Object.entries(levels))assert.deepEqual([...(byLevel[Number(level)]??[])].sort(),[...ids].sort(),'niveau Piscine '+level);
});

test('Piscine (pack) : sujets de l’ancien examen final, placés par le pack et rattachés à une leçon',()=>{
  const expected:Record<string,{allowed:string[];lesson:string}>={
    count_alpha:{allowed:['write','printf'],lesson:'char-sets'},
    ord_alphlong:{allowed:['write','malloc','free'],lesson:'words'},
    str_maxlenoc:{allowed:['write','malloc','free'],lesson:'char-sets'}
  };
  for(const [id,wanted] of Object.entries(expected)){
    const e=packExercises.find(item=>item.id===id);
    assert.ok(e,id);
    assert.equal(exerciseKind(e),'program',id);
    assert.deepEqual(e.exam,[{track:'piscine',level:3,pool:'current'}],id);
    assert.ok(!baseExamPlacements[id],id+' : placé par le pack, pas par la table de base');
    assert.deepEqual(e.allowedFunctions,wanted.allowed,id);
    assert.ok(e.testCases.some(t=>t.hidden)&&e.testCases.some(t=>!t.hidden),id+' : tests visibles et cachés');
    assert.equal(e.hints.length,4,id);
    assert.equal(lessonForSkills(e.skills)?.id,wanted.lesson,id+' : leçon');
  }
});

test('Rank 04 (lot F) : placements des sujets de processus et d’analyse',()=>{
  const expected:Record<string,{level:number;pool:'current'|'legacy'}>={ft_popen:{level:1,pool:'current'},picoshell:{level:1,pool:'current'},sandbox:{level:1,pool:'current'},argo:{level:2,pool:'current'},vbc:{level:2,pool:'current'},microshell:{level:1,pool:'legacy'}};
  for(const [id,p] of Object.entries(expected)){
    const e=exercises.find(item=>item.id===id);
    assert.ok(e,id);
    assert.deepEqual(e.exam,[{track:'rank04',...p}],id);
    assert.ok(e.testCases.some(t=>t.hidden)&&e.testCases.some(t=>!t.hidden),id+' : tests visibles et cachés');
    assert.equal(e.hints.length,4,id);
  }
  for(const id of ['ft_popen','picoshell','sandbox','argo'])assert.equal(exerciseKind(exercises.find(e=>e.id===id)!),'function',id);
  for(const id of ['vbc','microshell'])assert.equal(exerciseKind(exercises.find(e=>e.id===id)!),'program',id);
});

test('Rank 04 : fonctions autorisées et prototypes du sujet réel',()=>{
  const get=(id:string)=>exercises.find(e=>e.id===id)!;
  assert.deepEqual([...get('ft_popen').allowedFunctions].sort(),['close','dup2','execvp','exit','fork','pipe']);
  assert.deepEqual([...get('picoshell').allowedFunctions].sort(),['close','dup2','execvp','exit','fork','pipe','wait']);
  assert.ok(get('sandbox').allowedFunctions.includes('strsignal')&&!get('sandbox').allowedFunctions.includes('_exit'));
  assert.ok(get('microshell').allowedFunctions.includes('execve')&&!get('microshell').allowedFunctions.includes('execvp'));
  assert.ok(get('microshell').prototype.includes('char **envp'));
  assert.ok(get('argo').prototype.includes('int\targo(json *dst, FILE *stream);'));
  assert.ok(!get('vbc').allowedFunctions.includes('exit'));
});

test('Rank 03 : fonctions autorisées réelles, harnesses de lecture/mémoire et tests de sujet',()=>{
  const get=(id:string)=>packExercises.find(e=>e.id===id)!;
  assert.deepEqual([...get('filter').allowedFunctions].sort(),['calloc','free','malloc','perror','printf','read','realloc','strlen']);
  assert.ok(get('filter').linkFlags?.includes('-Wl,--wrap=read')&&get('filter').harness.includes('__wrap_read'));
  assert.deepEqual([...get('n_queens').allowedFunctions].sort(),['atoi','fprintf','write']);
  assert.ok(get('n_queens').testCases.every(t=>t.compare==='sorted-lines'||t.expected===''));
  assert.deepEqual([...get('rip').allowedFunctions].sort(),['puts','write']);
  assert.ok(get('powerset').allowedFunctions.includes('malloc')&&get('tsp').allowedFunctions.includes('sqrtf')&&!get('tsp').allowedFunctions.includes('printf'));
  assert.ok(get('tsp').testCases.every(t=>!t.stdin||/^(-?[\d.]+, -?[\d.]+\n?)+$/.test(t.stdin)));
  const gnl=get('broken_gnl');
  assert.ok(['-Wl,--wrap=malloc','-Wl,--wrap=free'].every(f=>gnl.linkFlags?.includes(f)));
  assert.ok(gnl.harness.includes('__wrap_malloc')&&gnl.harness.includes('__wrap_free'));
  assert.equal(gnl.defines?.BUFFER_SIZE,'3');
});
