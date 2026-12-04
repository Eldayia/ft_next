import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {launchBrowser} from './browser.js';
import {startTestServer} from './test-server.js';

const username='qa-lessons-'+randomUUID().slice(0,8);
let userId='';

const browser=await launchBrowser();
const server=await startTestServer();
const base=server.base;
const page=await browser.newPage({viewport:{width:1440,height:1000}});
const errors:string[]=[];
page.on('pageerror',e=>errors.push(e.message));

try {
  await page.goto(base);
  await page.getByLabel('Ton blaze',{exact:true}).fill(username);
  await page.getByRole('button',{name:'Entrer'}).click();
  await page.getByRole('button',{name:'Apprendre',exact:true}).waitFor();
  userId=(await page.evaluate(async()=>fetch('/api/auth/me').then(r=>r.json()))).user.id;
  await page.getByRole('button',{name:'Apprendre',exact:true}).click();
  await page.getByRole('button',{name:'Leçons',exact:true}).click();
  await page.getByRole('button',{name:/Division, modulo et affichage/}).click();
  await page.getByText("int zero = 0;",{exact:true}).waitFor();
  await page.getByText('Zéro numérique ; utilisé comme valeur, index ou condition fausse.',{exact:true}).waitFor();

  // Onglets de section et résumé rapide : l'état actif est exposé aux technologies d'assistance.
  const tabs=page.getByRole('tablist').getByRole('tab');
  assert.equal(await tabs.first().getAttribute('aria-selected'),'true');
  assert.equal(await tabs.nth(1).getAttribute('aria-selected'),'false');
  await tabs.nth(1).click();
  assert.equal(await tabs.nth(1).getAttribute('aria-selected'),'true');
  const summaryToggle=page.getByRole('button',{name:'Résumé 30 secondes'});
  assert.equal(await summaryToggle.getAttribute('aria-expanded'),'false');
  await summaryToggle.click();
  assert.equal(await summaryToggle.getAttribute('aria-expanded'),'true');
  await summaryToggle.click();
  assert.equal(await summaryToggle.getAttribute('aria-expanded'),'false');

  await page.getByRole('button',{name:'Compris',exact:true}).click();
  await page.getByText('Lecture enregistrée',{exact:true}).waitFor();

  const state=await page.evaluate(async()=>fetch('/api/state').then(r=>r.json()));
  assert.ok(state.lessonsViewed.numbers);
  const before=state.mastery.putnbr.masteryProbability;

  await page.getByRole('button',{name:/Faire un exercice/}).click();
  await page.getByRole('heading',{name:'ft_putnbr',exact:true}).waitFor();
  const after=await page.evaluate(async()=>fetch('/api/state').then(r=>r.json()));
  assert.equal(after.mastery.putnbr.masteryProbability,before);
  assert.deepEqual(errors,[]);
  console.log('E2E leçons OK : lecture enregistrée sans augmenter la maîtrise, puis exercice lié.');
} finally {
  await browser.close();
  await server.close();
}
