import assert from 'node:assert/strict';
import test from 'node:test';
import {seed} from '../src/core/engine.js';
import {exportFile,importedState} from '../src/server/backup.js';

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
