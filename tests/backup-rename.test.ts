import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {exerciseById} from '../content/exercises.js';
import {seed,startAttempt} from '../src/core/engine.js';
import {exportFile,importedState,replaceState} from '../src/server/backup.js';
import {startTestServer} from './test-server.js';

test('les nouveaux exports Ft_Next utilisent le marqueur de marque',()=>{
  const state=seed();
  const file=exportFile('profil',state);
  assert.equal(file.app,'Ft_Next');
  assert.equal(importedState(file).schemaVersion,state.schemaVersion);
});

test('les exports historiques app=next restent importables',()=>{
  const file=exportFile('profil',seed());
  assert.equal(importedState({...file,app:'next'}).schemaVersion,1);
});

test('un marqueur de marque inconnu est refusé sans ambiguïté',()=>{
  const file=exportFile('profil',seed());
  assert.throws(()=>importedState({...file,app:'autre-app'}),/sauvegarde Ft_Next/i);
});

// Objet relu par JSON.parse : `key` est une vraie propriété propre et énumérable (pas le setter __proto__), entourée de `fields`.
const ownKey=(key:string,value:unknown,fields:Record<string,unknown>={})=>{
  const object=JSON.parse(`{${JSON.stringify(key)}:${JSON.stringify(value)}${Object.keys(fields).length?`,${JSON.stringify(fields).slice(1)}`:'}'}`);
  assert.equal(Object.hasOwn(object,key),true);return object as Record<string,any>;
};
// Export réel (tentative en cours) sérialisé puis relu par JSON.parse, comme le fait body-parser.
const parsedExport=(app='Ft_Next')=>{const state=seed();startAttempt(state,exerciseById('ft_putchar'),'free');return JSON.parse(JSON.stringify({...exportFile('profil',state),app})) as any;};
const invalid=(e:unknown)=>typeof e==='object'&&e!==null&&(e as {status?:number}).status===400;

test('les clés de prototype créées par JSON.parse sont refusées à la racine et à chaque niveau',()=>{
  const places:Array<[string,(f:any,key:string)=>unknown]>=[
    ['racine',(f,key)=>ownKey(key,{polluted:true},f)],
    ['state',(f,key)=>{f.state=ownKey(key,{polluted:true},f.state);return f;}],
    ['profile',(f,key)=>{f.state.profile=ownKey(key,{polluted:true},f.state.profile);return f;}],
    ['tentative',(f,key)=>{f.state.attempts[0]=ownKey(key,{polluted:true},f.state.attempts[0]);return f;}],
    ['donnée d’événement',(f,key)=>{f.state.events[0].data=ownKey(key,{polluted:true},f.state.events[0].data);return f;}],
  ];
  for(const key of ['__proto__','constructor','prototype'])for(const [where,place] of places){
    assert.throws(()=>importedState(place(parsedExport(),key)),(e:Error)=>invalid(e)&&e.message===`Sauvegarde Ft_Next invalide : clé « ${key} » interdite.`,`${where} : ${key}`);
    // Témoin : la même position avec une clé inoffensive passe, le refus vient bien de la clé.
    assert.doesNotThrow(()=>importedState(place(parsedExport(),'extra')),`témoin ${where}`);
  }
});

test('les exports valides, actuels et historiques, s’importent toujours après un aller-retour JSON',()=>{
  for(const app of ['Ft_Next','next']){
    const file=parsedExport(app);
    const state=importedState(file);
    assert.equal(state.schemaVersion,1);
    assert.equal(state.attempts.length,1);
    assert.equal(state.attempts[0].id,file.state.attempts[0].id);
    assert.deepEqual(Object.keys(state),Object.keys(file.state),'aucune clé ajoutée ni perdue');
    assert.equal(Object.getPrototypeOf(state),Object.prototype);
  }
});

test('/import remplace l’état cible par les seules propriétés propres de la source sans toucher son prototype',()=>{
  const target=seed();
  const source=JSON.parse('{"__proto__":{"polluted":true},"schemaVersion":1}');
  replaceState(target,source);
  assert.equal(Object.getPrototypeOf(target),Object.prototype,'le prototype de la cible ne change pas');
  assert.deepEqual(Object.keys(target),['__proto__','schemaVersion']);
  assert.equal(({} as any).polluted,undefined);
  assert.equal(Object.hasOwn(target,'attempts'),false,'l’ancien contenu est retiré');
  // Cas normal : contenu remplacé à l’identique, prototype inchangé.
  const other=seed(),imported=importedState(parsedExport());
  replaceState(other,imported);
  assert.deepEqual(Object.keys(other),Object.keys(imported));
  assert.equal(other.attempts.length,1);
  assert.equal(Object.getPrototypeOf(other),Object.prototype);
});

test('une imbrication déraisonnable est refusée proprement avant structuredClone',()=>{
  const nested=(depth:number)=>JSON.parse('['.repeat(depth)+'0'+']'.repeat(depth));
  const withDepth=(depth:number)=>{const file=parsedExport();file.state.events[0].data.deep=nested(depth);return file;};
  assert.equal(importedState(withDepth(10)).events.length,3,'une imbrication raisonnable passe');
  assert.throws(()=>importedState(withDepth(1000)),(e:Error)=>invalid(e)&&/trop profonde/.test(e.message));
});

test('/import HTTP : une clé __proto__ du corps JSON est refusée (400) et laisse l’état intact',async()=>{
  const server=await startTestServer();
  const username='qa-'+randomUUID().slice(0,8);
  let cookie='';
  const post=async(route:string,body:string)=>{
    const r=await fetch(server.base+'/api'+route,{method:'POST',headers:{'Content-Type':'application/json',Cookie:cookie},body});
    const c=r.headers.get('set-cookie');if(c)cookie=c.split(';')[0];
    return {status:r.status,data:await r.json()};
  };
  const attempts=async()=>((await (await fetch(server.base+'/api/state',{headers:{Cookie:cookie}})).json()).attempts as unknown[]).length;
  try{
    assert.equal((await post('/auth/login',JSON.stringify({username}))).status,200);
    const file=parsedExport();
    const refused=await post('/import',JSON.stringify({...file,state:ownKey('__proto__',{polluted:true},file.state)}));
    assert.equal(refused.status,400);
    assert.match(refused.data.error,/clé « __proto__ » interdite/);
    assert.equal(await attempts(),0,'l’état stocké n’a pas été modifié');
    assert.deepEqual(await post('/import',JSON.stringify(file)),{status:200,data:{imported:true,attempts:1}});
    assert.equal(await attempts(),1);
  }finally{
    await server.close();
  }
});
