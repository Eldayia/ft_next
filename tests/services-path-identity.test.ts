import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempSync,mkdirSync,symlinkSync,rmSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {sameInstallationPath} from '../scripts/path-identity.js';

test('les chemins canoniques identiques désignent la même installation',()=>{
  const temp=mkdtempSync(path.join(os.tmpdir(),'ft-next-path-'));
  try{
    const root=path.join(temp,'Ft_Next');
    mkdirSync(root);
    assert.equal(sameInstallationPath(root,root),true);
  }finally{rmSync(temp,{recursive:true,force:true});}
});

test('un ancien symlink vers le nouveau root garde la même identité',()=>{
  const temp=mkdtempSync(path.join(os.tmpdir(),'ft-next-path-'));
  try{
    const root=path.join(temp,'Ft_Next');
    const legacy=path.join(temp,'Ft-Next');
    mkdirSync(root);
    symlinkSync(root,legacy,'dir');
    assert.equal(sameInstallationPath(legacy,root),true);
  }finally{rmSync(temp,{recursive:true,force:true});}
});

test('deux répertoires existants différents ne prouvent pas la même installation',()=>{
  const temp=mkdtempSync(path.join(os.tmpdir(),'ft-next-path-'));
  try{
    const first=path.join(temp,'first');
    const second=path.join(temp,'second');
    mkdirSync(first);
    mkdirSync(second);
    assert.equal(sameInstallationPath(first,second),false);
  }finally{rmSync(temp,{recursive:true,force:true});}
});

test('un chemin inexistant ne peut pas prouver une identité',()=>{
  const temp=mkdtempSync(path.join(os.tmpdir(),'ft-next-path-'));
  try{
    const root=path.join(temp,'Ft_Next');
    mkdirSync(root);
    assert.equal(sameInstallationPath(path.join(temp,'missing'),root),false);
    assert.equal(sameInstallationPath(path.join(temp,'missing'),path.join(temp,'missing')),false);
  }finally{rmSync(temp,{recursive:true,force:true});}
});
