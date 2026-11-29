import assert from 'node:assert/strict';
import {test} from 'node:test';
import {exerciseState,filterCatalog,groupByLevel,groupTitle,inTrack,kindOf,levelsOf,notionsOf,placementBadge,placementLine,type CatalogExercise} from '../src/ui/catalog-filters';

const ex=(id:string,category:string,extra:Partial<CatalogExercise>={}):CatalogExercise=>({id,title:id,category,skills:['s.'+id],prototype:`void ${id}(void)`,color:'gray',...extra});
const catalog:CatalogExercise[]=[
  ex('ft_putnbr','Nombres'),
  ex('ft_strlen','Strings',{exam:[{track:'piscine',level:1,pool:'current'},{track:'rank02',level:1,pool:'current'}]}),
  ex('fizzbuzz','Bases',{prototype:'int main(void)',exam:[{track:'rank02',level:1,pool:'current'}]}),
  ex('ft_atoi_base','Nombres',{exam:[{track:'rank02',level:3,pool:'current'}],color:'red'}),
  ex('get_next_line','Parsing',{exam:[{track:'rank03',level:2,pool:'current'},{track:'rank03',level:1,pool:'legacy'}],kind:'program',due:true}),
  ex('microshell','Processus',{exam:[{track:'rank04',level:1,pool:'legacy'}],color:'green'}),
  ex('explicit','Bases',{exam:[{track:'fundamentals',level:1,pool:'current'}]}),
];
const ids=(list:CatalogExercise[])=>list.map(e=>e.id);

test('le type se déduit de kind, sinon du prototype',()=>{
  assert.equal(kindOf(catalog[0]),'function');
  assert.equal(kindOf(catalog[2]),'program');
  assert.equal(kindOf(catalog[4]),'program');
  assert.deepEqual(ids(filterCatalog(catalog,{kind:'program'})),['fizzbuzz','get_next_line']);
});

test('les parcours se calculent depuis les placements',()=>{
  assert.deepEqual(ids(filterCatalog(catalog,{track:'rank02'})),['ft_strlen','fizzbuzz','ft_atoi_base']);
  assert.deepEqual(ids(filterCatalog(catalog,{track:'piscine'})),['ft_strlen']);
  assert.deepEqual(ids(filterCatalog(catalog,{track:'rank03'})),['get_next_line']);
  assert.deepEqual(ids(filterCatalog(catalog,{track:'historique'})),['get_next_line','microshell']);
  assert.deepEqual(ids(filterCatalog(catalog,{track:'fondamentaux'})),['ft_putnbr','explicit']);
  assert.deepEqual(ids(filterCatalog(catalog,{track:'rank04'})),[]);
  assert.equal(inTrack(catalog[0],'rank02'),false);
});

test('niveaux : liste, filtre et groupes',()=>{
  assert.deepEqual(levelsOf(catalog,'rank02'),[1,3]);
  assert.deepEqual(levelsOf(catalog,'fondamentaux'),[]);
  assert.deepEqual(ids(filterCatalog(catalog,{track:'rank02',level:3})),['ft_atoi_base']);
  assert.deepEqual(filterCatalog(catalog,{track:'rank03',level:1}),[]);
  const groups=groupByLevel(catalog,'rank02');
  assert.deepEqual(groups.map(g=>[g.level,ids(g.items)]),[[1,['ft_strlen','fizzbuzz']],[3,['ft_atoi_base']]]);
  assert.deepEqual(groupByLevel(catalog,'rank02',3).map(g=>g.level),[3]);
  assert.deepEqual(groupByLevel(catalog,'historique').map(g=>[g.rank,g.level,ids(g.items)]),[['rank03',1,['get_next_line']],['rank04',1,['microshell']]]);
  assert.equal(groupTitle(2,20),'Niveau 2 · 20 exercices');
  assert.equal(groupTitle(1,1),'Niveau 1 · 1 exercice');
  assert.equal(groupTitle(1,2,'rank04'),'Rank 04 · Niveau 1 · 2 exercices');
});

test('notions calculées depuis le catalogue',()=>{
  assert.deepEqual(notionsOf(catalog),[
    {name:'Bases',count:2},{name:'Nombres',count:2},{name:'Parsing',count:1},{name:'Processus',count:1},{name:'Strings',count:1}]);
  assert.deepEqual(ids(filterCatalog(catalog,{notion:'Nombres'})),['ft_putnbr','ft_atoi_base']);
});

test('états : due prime, puis couleur, puis tentatives',()=>{
  assert.equal(exerciseState(catalog[4],3),'due');
  assert.equal(exerciseState(catalog[3],3),'fragile');
  assert.equal(exerciseState(catalog[5],3),'stable');
  assert.equal(exerciseState(catalog[0],0),'untried');
  assert.equal(exerciseState(catalog[0],2),'to-confirm');
  assert.deepEqual(ids(filterCatalog(catalog,{state:'untried'},{attempts:()=>0})),['ft_putnbr','ft_strlen','fizzbuzz','explicit']);
  assert.deepEqual(ids(filterCatalog(catalog,{state:'due'})),['get_next_line']);
});

test('la recherche couvre titre, id, catégorie et compétences, sans accents ni casse',()=>{
  const skillTitle=(id:string)=>id==='s.fizzbuzz'?'Boucles et conditions':undefined;
  assert.deepEqual(ids(filterCatalog(catalog,{query:'  PUTNBR '})),['ft_putnbr']);
  assert.deepEqual(ids(filterCatalog(catalog,{query:'processus'})),['microshell']);
  assert.deepEqual(ids(filterCatalog(catalog,{query:'conditions'},{skillTitle})),['fizzbuzz']);
  assert.deepEqual(ids(filterCatalog(catalog,{query:'boucles'})),[]);
  assert.deepEqual(ids(filterCatalog(catalog,{query:'Mémoire'})),[]);
  assert.deepEqual(ids(filterCatalog(catalog,{query:'strings',track:'rank02',kind:'function'})),['ft_strlen']);
});

test('libellés de placement',()=>{
  assert.equal(placementLine(catalog[3]),'Exam Rank 02 · niveau 3 · fonction');
  assert.equal(placementLine(catalog[1]),'Exam Piscine · niveau 1 ; Exam Rank 02 · niveau 1 · fonction');
  assert.equal(placementLine(catalog[0]),'Fondamentaux · fonction');
  assert.equal(placementLine(catalog[4]),'Exam Rank 03 · niveau 2 ; Exam Rank 03 · niveau 1 · historique · programme');
  assert.equal(placementBadge(catalog[3]),'Rank 02 · N3');
  assert.equal(placementBadge(catalog[1],'rank02'),'Rank 02 · N1');
  assert.equal(placementBadge(catalog[1],'piscine'),'Piscine · N1');
  assert.equal(placementBadge(catalog[0]),'Fondamentaux');
});
