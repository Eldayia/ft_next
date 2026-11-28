import assert from 'node:assert/strict';
import {test} from 'node:test';
import {PAGES,SECTIONS,contextOf,crumbs,normalizeRoute,parseHash,titleFor,toHash,type Route} from '../src/ui/navigation';

const routes:Route[]=[
  {page:'now'},{page:'progress'},{page:'account'},{page:'sim'},
  ...SECTIONS.map(section=>({page:'learn',section}) as Route),
  {page:'learn',section:'lecons',lessonId:'numbers'},
  {page:'learn',section:'preparation-c',axis:'strings'},
  {page:'learn',section:'preparation-c',axis:'other'},
  {page:'now',exerciseId:'ft_putnbr'},
  {page:'learn',section:'entrainement',exerciseId:'ft_putnbr'},
  {page:'learn',section:'lecons',lessonId:'numbers',exerciseId:'ft_putnbr'},
  {page:'learn',section:'preparation-c',axis:'strings',attemptId:'a-1'},
  {page:'progress',attemptId:'3f2c'},
  {page:'learn',section:'sprint',sessionId:'s-9'},
  {page:'sim',sessionId:'s-1'},
];

test('toutes les routes font l’aller-retour par le hash',()=>{
  for(const route of routes){
    const hash=toHash(route);
    assert.match(hash,/^#\/[a-z0-9%._-]+(\/[a-zA-Z0-9%._-]+)*$/,hash);
    assert.deepEqual(parseHash(hash),normalizeRoute(route),hash);
  }
  assert.equal(new Set(routes.map(toHash)).size,routes.length);
  assert.equal(PAGES.length,5);
});

test('les adresses inconnues ou abîmées retombent sur Maintenant',()=>{
  for(const hash of ['','#','#/','#/inconnu','#/%E0%A4%A','#/exercice/ft_putnbr'])assert.deepEqual(parseHash(hash),{page:'now'},hash);
  assert.deepEqual(parseHash('#/inconnu'),{page:'now'});
  assert.deepEqual(parseHash('#/%E0%A4%A'),{page:'now'});
});

test('les anciens intitulés et rubriques inconnues redirigent vers l’Entraînement',()=>{
  for(const slug of ['recommandee','classique','aleatoire','nimporte-quoi',''])
    assert.deepEqual(parseHash('#/apprendre/'+slug),{page:'learn',section:'entrainement'},slug);
  assert.deepEqual(parseHash('#/apprendre'),{page:'learn',section:'entrainement'});
});

test('une seule surcouche est conservée et le contexte reste cohérent',()=>{
  assert.deepEqual(normalizeRoute({page:'progress',section:'lecons',lessonId:'x'}),{page:'progress'});
  assert.deepEqual(normalizeRoute({page:'learn',section:'sprint',lessonId:'x',exerciseId:'e',attemptId:'a'}),{page:'learn',section:'sprint',attemptId:'a'});
  assert.deepEqual(contextOf({page:'learn',section:'lecons',lessonId:'numbers',attemptId:'a'}),{page:'learn',section:'lecons',lessonId:'numbers'});
  assert.deepEqual(parseHash('#/maintenant/exercice'),{page:'now'});
  assert.deepEqual(parseHash('#/apprendre/lecons/exercice/ft_putnbr'),{page:'learn',section:'lecons',exerciseId:'ft_putnbr'});
});

test('le fil d’Ariane suit l’origine et ne lie que les parents',()=>{
  const lookup={
    exercise:(id:string)=>id==='ft_putnbr'?'ft_putnbr':undefined,
    lesson:(id:string)=>id==='numbers'?'Division, modulo et affichage':undefined,
    axis:(id:string)=>id==='strings'?'Chaînes':undefined,
    attemptExercise:()=>({id:'ft_putnbr',title:'ft_putnbr'}),
  };
  const labels=(route:Route)=>crumbs(route,lookup).map(crumb=>crumb.label);
  assert.deepEqual(labels({page:'now'}),['Maintenant']);
  assert.deepEqual(labels({page:'now',attemptId:'a'}),['Maintenant','ft_putnbr','Atelier']);
  assert.deepEqual(labels({page:'learn',section:'entrainement',exerciseId:'ft_putnbr'}),['Apprendre','Entraînement','ft_putnbr']);
  assert.deepEqual(labels({page:'learn',section:'lecons',lessonId:'numbers'}),['Apprendre','Leçons','Division, modulo et affichage']);
  assert.deepEqual(labels({page:'learn',section:'preparation-c',axis:'strings'}),['Apprendre','Préparation C','Chaînes']);
  assert.deepEqual(labels({page:'progress',attemptId:'a'}),['Progrès','ft_putnbr','Atelier']);
  assert.deepEqual(labels({page:'sim',sessionId:'s'}),['Simuler','Session']);
  assert.deepEqual(labels({page:'account'}),['Compte et réglages']);

  const atelier=crumbs({page:'learn',section:'entrainement',attemptId:'a'},lookup);
  assert.deepEqual(atelier.map(crumb=>crumb.route?toHash(crumb.route):null),[
    '#/apprendre/entrainement','#/apprendre/entrainement','#/apprendre/entrainement/exercice/ft_putnbr',null]);
  const page=crumbs({page:'learn',section:'lecons'},lookup);
  assert.equal(page.at(-1)?.route,undefined);
  assert.ok(page.slice(0,-1).every(crumb=>crumb.route));
});

test('le titre du document reprend le chemin courant',()=>{
  assert.equal(titleFor({page:'now'}),'Maintenant — Ft_Next');
  assert.equal(titleFor({page:'learn',section:'sprint'}),'Sprint · Apprendre — Ft_Next');
});
