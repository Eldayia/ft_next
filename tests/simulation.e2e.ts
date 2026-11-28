import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {exerciseById} from '../content/exercises.js';
import {launchBrowser} from './browser.js';
import {startTestServer} from './test-server.js';

const username='qa-sim-'+randomUUID().slice(0,8);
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
  await page.getByRole('button',{name:'Simuler',exact:true}).waitFor();
  userId=(await page.evaluate(async()=>fetch('/api/auth/me').then(r=>r.json()))).user.id;
  await page.getByRole('button',{name:'Simuler',exact:true}).click();
  await page.getByRole('button',{name:/Commencer la simulation/}).click();
  await page.getByText(/SIMULATION · 1 \/ 5/).waitFor();
  const blocked=await page.evaluate(async()=>fetch('/api/lessons/numbers').then(r=>r.status));
  assert.equal(blocked,400);

  for(let i=0;i<5;i++){
    const state=await page.evaluate(async()=>fetch('/api/state').then(r=>r.json()));
    const session=state.sessions.find((s:any)=>s.kind==='simulation'&&!s.finishedAt);
    assert.ok(session);
    const attempt=state.attempts.find((a:any)=>a.sessionId===session.id&&a.status==='active');
    assert.ok(attempt);
    const solution=exerciseById(attempt.exerciseId).solution;

    await page.getByLabel('Code C').fill(solution);
    await page.getByRole('button',{name:'Compiler et tester'}).click();
    await page.getByText(/Soumission enregistrée/).waitFor({timeout:60000});
    await page.getByRole('button',{name:'Terminer',exact:true}).click();
    await page.getByRole('button',{name:i===4?'Voir le bilan':'Exercice suivant'}).click();
  }

  await page.getByRole('heading',{name:'Bilan de simulation'}).waitFor();
  await page.getByText('100 / 100',{exact:true}).waitFor();
  const finalState=await page.evaluate(async()=>fetch('/api/state').then(r=>r.json()));
  const latest=[...finalState.sessions].reverse().find((s:any)=>s.kind==='simulation');
  assert.ok(latest.finishedAt);
  assert.equal(latest.score,100);
  assert.ok(finalState.evidence.length>0);
  assert.deepEqual(errors,[]);
  console.log('E2E simulation OK : aucune aide pendant, score final, preuves réinjectées après le bilan.');
} finally {
  await browser.close();
  await server.close();
}
