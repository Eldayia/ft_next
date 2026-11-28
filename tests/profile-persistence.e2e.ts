import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import type {BrowserContext,Page} from '@playwright/test';
import {launchPersistentBrowser} from './browser.js';
import {startTestServer} from './test-server.js';

const username='qa-persist-'+randomUUID().slice(0,8);
const userDataDir=await mkdtemp(path.join(os.tmpdir(),'ft-next-profile-'));
let server:Awaited<ReturnType<typeof startTestServer>>|undefined;
let context:BrowserContext|undefined;
let page:Page|undefined;

try{
  server=await startTestServer();
  context=await launchPersistentBrowser(userDataDir);
  page=context.pages()[0]??await context.newPage();
  await page.goto(server.base);
  await page.getByLabel('Ton blaze',{exact:true}).fill(username);
  await page.getByRole('button',{name:'Entrer'}).click();
  await page.getByRole('button',{name:'Compte et réglages'}).waitFor();
  await page.getByRole('heading',{name:'Bonjour '+username+'.'}).waitFor();
  const first=await page.evaluate(async()=>fetch('/api/auth/me').then(r=>r.json()));
  assert.equal(first.user.username,username);

  await context.close();
  context=await launchPersistentBrowser(userDataDir);
  page=context.pages()[0]??await context.newPage();
  let failedMeOnce=false;
  await page.route('**/api/auth/me',async route=>{
    if(!failedMeOnce){
      failedMeOnce=true;
      await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Panne temporaire simulée.'})});
      return;
    }
    await route.continue();
  });
  await page.goto(server.base);
  await page.getByText('Panne temporaire simulée.').waitFor();
  assert.equal(await page.getByLabel('Ton blaze',{exact:true}).count(),0,'une panne réseau ne doit pas afficher la connexion');
  await page.getByRole('button',{name:'Réessayer'}).click();
  await page.getByRole('heading',{name:'Bonjour '+username+'.'}).waitFor();
  await page.unroute('**/api/auth/me');
  const reopened=await page.evaluate(async()=>fetch('/api/auth/me').then(r=>r.json()));
  assert.equal(reopened.user.id,first.user.id);

  await page.getByRole('button',{name:'Compte et réglages'}).click();
  await page.getByRole('button',{name:'Changer de blaze'}).click();
  await page.getByLabel('Ton blaze',{exact:true}).waitFor();
  const afterLogout=await page.evaluate(async()=>fetch('/api/auth/me').then(r=>r.json()));
  assert.equal(afterLogout.user,null);
  console.log('E2E persistance profil OK : fermeture/réouverture du même profil conserve la session; logout la supprime.');
}finally{
  await context?.close();
  await server?.close();
  await rm(userDataDir,{recursive:true,force:true});
}
