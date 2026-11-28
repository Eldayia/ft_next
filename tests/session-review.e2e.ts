import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {launchBrowser} from './browser.js';
import {startTestServer} from './test-server.js';

const server=await startTestServer();
let browser:Awaited<ReturnType<typeof launchBrowser>>|undefined;
try{
  browser=await launchBrowser();
  const page=await browser.newPage({viewport:{width:1440,height:1000}});
  const errors:string[]=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(server.base);
  await page.getByLabel('Ton blaze',{exact:true}).fill('qa-review-'+randomUUID().slice(0,8));
  await page.getByRole('button',{name:'Entrer'}).click();
  await page.getByRole('heading',{name:/Bonjour/}).waitFor();

  await page.evaluate(async()=>{
    const startResponse=await fetch('/api/sessions',{
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({kind:'sprint'}),
    });
    if(!startResponse.ok)throw new Error(`API /sessions: ${startResponse.status}`);
    const {session}=await startResponse.json();
    const attemptId=session.attemptIds[0];
    if(!attemptId)throw new Error('La session de test n’a pas créé sa première tentative.');
    const attemptResponse=await fetch(`/api/attempts/${attemptId}/finish`,{
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({abandon:true}),
    });
    if(!attemptResponse.ok)throw new Error(`API finish attempt: ${attemptResponse.status}`);
    const sessionResponse=await fetch(`/api/sessions/${session.id}/finish`,{
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({}),
    });
    if(!sessionResponse.ok)throw new Error(`API finish session: ${sessionResponse.status}`);
  });

  await page.reload();
  await page.getByRole('heading',{name:/Bonjour/}).waitFor();
  await page.getByRole('button',{name:'Apprendre',exact:true}).click();
  await page.getByRole('button',{name:'Sprint',exact:true}).click();
  await page.getByRole('heading',{name:'Sessions précédentes'}).waitFor();
  await page.getByRole('button',{name:/Voir le bilan/}).last().click();
  await page.getByRole('heading',{name:'Bilan du Sprint'}).waitFor();

  await page.locator('.history button').filter({hasText:'Revoir'}).first().click();
  await page.getByText('ATELIER C / NORMAL',{exact:true}).waitFor();
  await page.getByRole('button',{name:'← Retour',exact:true}).click();
  await page.getByRole('heading',{name:'Bilan du Sprint'}).waitFor();
  await page.getByRole('button',{name:'← Retour aux sessions',exact:true}).click();
  await page.getByRole('heading',{name:'Sessions précédentes'}).waitFor();
  assert.deepEqual(errors,[]);
  console.log('E2E OK : bilan Sprint → Revoir la tentative → retour au bilan → retour aux sessions.');
}finally{
  await browser?.close();
  await server.close();
}
