import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {exerciseById} from '../content/exercises.js';
import {launchBrowser} from './browser.js';
import {startTestServer} from './test-server.js';

const username='qa-e2e-'+randomUUID().slice(0,8);
const browser=await launchBrowser();
const server=await startTestServer();
const base=server.base;
const page=await browser.newPage({viewport:{width:1440,height:1000}});
const errors:string[]=[];
page.on('pageerror',e=>errors.push(e.message));
let userId='';

try{
  await page.route('**/api/updates', route => route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({
    currentVersion:'0.1.0',latestVersion:'0.2.0',releaseUrl:'https://github.com/Eldayia/ft_next/releases/tag/v0.2.0',available:true,supported:true,offerId:'e2e-offer',cachedUntil:Date.now()+1000
  })}));
  await page.goto(base);
  await page.getByText('Nouvelle version disponible :').waitFor();
  const updateLink=page.getByRole('link',{name:'Notes de version →'});
  assert.equal(await updateLink.getAttribute('href'),'https://github.com/Eldayia/ft_next/releases/tag/v0.2.0');
  assert.equal(await updateLink.getAttribute('rel'),'noopener noreferrer');
  await page.getByLabel('Ton blaze',{exact:true}).fill(username);
  await page.getByRole('button',{name:'Entrer'}).click();
  await page.getByRole('heading',{name:'Bonjour '+username+'.'}).waitFor();

  const me=await page.evaluate(async()=>fetch('/api/auth/me').then(r=>r.json()));
  userId=me.user.id;

  await page.getByRole('button',{name:'Commencer',exact:false}).click();
  await page.getByLabel('Code C').fill(exerciseById('ft_putnbr').solution);
  await page.getByRole('button',{name:'Compiler et tester'}).click();
  await page.getByText('Tous les tests sont réussis.',{exact:true}).waitFor({timeout:60000});
  await page.getByRole('button',{name:'Terminer',exact:true}).click();
  await page.getByRole('heading',{name:'Ça fonctionne.'}).waitFor();

  const state=await page.evaluate(async()=>fetch('/api/state').then(r=>r.json()));
  assert.equal(state.attempts.length,1);
  assert.equal(state.evidence.length,3);
  assert.ok(state.mastery.putnbr.masteryProbability>.3);
  assert.notEqual(state.recommendation.exerciseId,'ft_putnbr');

  await page.reload();
  await page.getByRole('button',{name:'Progrès',exact:true}).click();
  await page.getByRole('heading',{name:'Historique des tentatives'}).waitFor();
  assert.equal((await page.evaluate(async()=>fetch('/api/state').then(r=>r.json()))).attempts[0].id,state.attempts[0].id);
  assert.deepEqual(errors,[]);
  console.log('E2E OK : blaze → recommandation → C compilé → preuves → progression → rechargement.');
}finally{
  await browser.close();
  await server.close();
}
