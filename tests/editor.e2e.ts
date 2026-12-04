import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import type {Page} from '@playwright/test';
import {launchBrowser,readCode} from './browser.js';
import {startTestServer} from './test-server.js';

const username='qa-editor-'+randomUUID().slice(0,8);
const server=await startTestServer();
let browser:Awaited<ReturnType<typeof launchBrowser>>|undefined;
const errors:string[]=[];

try{
  browser=await launchBrowser();
  const page=await browser.newPage({viewport:{width:1440,height:1000}});
  page.on('pageerror',error=>errors.push(error.message));
  // Hermetique : sans ce mock, une release GitHub plus recente fait render la notice fixe (#update-notice), qui intercepte les clics.
  const noUpdate=JSON.stringify({currentVersion:'0.1.0',latestVersion:'0.1.0',available:false,supported:true,cachedUntil:Date.now()+1000});
  await page.route('**/api/updates',route=>route.fulfill({status:200,contentType:'application/json',body:noUpdate}));
  const code=()=>readCode(page.getByLabel('Code C',{exact:true}));
  const drafts=async()=>(await page.evaluate(async()=>fetch('/api/state').then(r=>r.json()))).attempts.find((a:any)=>a.status==='active').code as string;
  const dialogOpen=()=>page.evaluate(()=>!!document.querySelector('dialog[open]'));
  const stored=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('ft-next:editor')??'{}'));
  const start=async(mode:RegExp)=>{
    await page.getByRole('button',{name:'Apprendre',exact:true}).click();
    await page.getByRole('button',{name:'Entraînement'}).click();
    await page.getByRole('button',{name:/ft_putnbr/}).first().click();
    await page.getByRole('button',{name:mode}).click();
    await page.getByLabel('Code C',{exact:true}).waitFor();
  };
  const settings=async(action:(page:Page)=>Promise<void>)=>{
    await page.getByRole('button',{name:'Compte et réglages'}).click();
    await page.getByRole('heading',{name:'Éditeur'}).waitFor();
    await action(page);
    await page.goBack();
    await page.getByLabel('Code C',{exact:true}).waitFor();
  };

  await page.goto(server.base);
  await page.getByLabel('Ton blaze',{exact:true}).fill(username);
  await page.getByRole('button',{name:'Entrer'}).click();
  await page.getByRole('heading',{name:'Bonjour '+username+'.'}).waitFor();

  // Libre : Tab insère une vraie tabulation, les parenthèses se ferment, « ? » reste une frappe.
  await start(/^Libre/);
  const editor=page.getByLabel('Code C',{exact:true});
  assert.equal(await page.locator('textarea[aria-label="Code C"]').count(),0);
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('a');
  await page.keyboard.press('Tab');
  await page.keyboard.type('b(');
  assert.match(await code(),/a\tb\(\)/);
  await page.keyboard.type('?');
  assert.equal(await dialogOpen(),false);
  assert.match(await code(),/\(\?\)/);

  // Le brouillon part au serveur sans changement de logique (650 ms).
  const typedNow=await code();
  await page.getByText('Sauvegardé',{exact:true}).first().waitFor();
  assert.equal(await drafts(),typedNow);

  // Échap puis Tab sort de l'éditeur.
  await page.keyboard.press('Escape');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(()=>!!document.activeElement?.closest('.cm-editor')),false);

  // Ctrl+Entrée lance la compilation (requête interceptée : le runner n'est pas nécessaire ici).
  await page.route('**/api/attempts/*/run',route=>route.fulfill({status:400,contentType:'application/json',body:JSON.stringify({error:'Interceptée par le test.'})}));
  await editor.click();
  const run=page.waitForRequest(request=>request.url().endsWith('/run'));
  await page.keyboard.press('Control+Enter');
  assert.equal(JSON.parse((await run).postData()??'{}').code,typedNow);
  await page.getByRole('alert').filter({hasText:'Interceptée par le test.'}).waitFor();
  await page.unroute('**/api/attempts/*/run');

  // Pendant la compilation l'éditeur est en lecture seule réelle : Tab, frappes et Retour arrière ne changent rien.
  await page.route('**/api/attempts/*/run',async route=>{await new Promise(resolve=>setTimeout(resolve,1500));await route.fulfill({status:400,contentType:'application/json',body:JSON.stringify({error:'Retardée par le test.'})});});
  await editor.click();
  const before=await code();
  await page.keyboard.press('Control+Enter');
  await page.getByRole('button',{name:'Compilation…'}).waitFor();
  await page.keyboard.press('Tab');
  await page.keyboard.type('QQQ');
  await page.keyboard.press('Backspace');
  assert.equal(await code(),before);
  await page.getByRole('alert').filter({hasText:'Retardée par le test.'}).waitFor();
  await page.unroute('**/api/attempts/*/run');

  // En-tête 42 : bouton puis raccourci, onze lignes de 80 colonnes, sans doublon.
  await settings(async p=>{await p.getByLabel('Login pour l’en-tête 42').fill('ada');await p.getByLabel('E-mail pour l’en-tête 42').fill('ada@student.42.fr');});
  await editor.click();
  await page.getByRole('button',{name:'En-tête 42'}).click();
  let lines=(await code()).split('\n');
  assert.ok(lines.slice(0,11).every(line=>line.length===80&&line.startsWith('/*')),lines.slice(0,11).join('\n'));
  assert.match(lines[5],/By: ada <ada@student\.42\.fr>/);
  assert.match(lines[3],/ft_putnbr\.c/);
  assert.equal(lines[11],'');
  const withHeader=(await code()).split('\n').length;
  await editor.click();
  await page.keyboard.press('Control+Alt+h');
  assert.equal((await code()).split('\n').length,withHeader);
  assert.equal((await code()).split('/* ****').length,3);

  // Préférences : la taille de police survit au rechargement et s'applique à l'éditeur.
  await settings(async p=>{await p.getByLabel('Taille de police').selectOption('18');});
  assert.equal(await page.evaluate(()=>getComputedStyle(document.querySelector('.cm-editor')!).fontSize),'18px');
  await page.reload();
  await editor.waitFor();
  assert.equal((await stored()).fontSize,18);
  assert.equal(await page.evaluate(()=>getComputedStyle(document.querySelector('.cm-editor')!).fontSize),'18px');

  // Vim : chargé à la demande, i / Échap / :w envoient le brouillon, :make compile.
  await settings(async p=>{await p.getByLabel('Raccourcis de l’éditeur').selectOption('vim');});
  await page.locator('.cm-vim-panel').waitFor();
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.press('i');
  await page.keyboard.type('VIMTEXT');
  await page.keyboard.press('Escape');
  assert.match(await code(),/VIMTEXT/);
  const saved=page.waitForRequest(request=>request.url().endsWith('/draft')&&(request.postData()??'').includes('VIMTEXT'),{timeout:400});
  await page.keyboard.type(':w');
  await page.keyboard.press('Enter');
  await saved;
  await page.route('**/api/attempts/*/run',route=>route.fulfill({status:400,contentType:'application/json',body:JSON.stringify({error:'Vim make intercepté.'})}));
  await page.keyboard.type(':make');
  await page.keyboard.press('Enter');
  await page.getByRole('alert').filter({hasText:'Vim make intercepté.'}).waitFor();
  await page.unroute('**/api/attempts/*/run');
  await settings(async p=>{await p.getByLabel('Raccourcis de l’éditeur').selectOption('standard');});
  await page.locator('.cm-vim-panel').waitFor({state:'detached'});

  // Complétion : activée dans les préférences, offerte en Libre, jamais en Hard.
  await settings(async p=>{await p.getByLabel(/Proposer une complétion/).check();});
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('\nretur');
  await page.locator('.cm-tooltip-autocomplete').waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('button',{name:/Terminer sans réussite/}).click();
  await page.getByText('Tentative enregistrée').first().waitFor();
  assert.equal(await editor.getAttribute('contenteditable'),'false');
  await page.getByRole('button',{name:/^← Retour/}).click();
  await page.getByRole('button',{name:/ft_putnbr/}).first().click();
  await page.getByRole('button',{name:/^Hard/}).click();
  await editor.waitFor();
  await editor.click();
  await page.keyboard.type('retur(');
  await page.waitForTimeout(500);
  assert.equal(await page.locator('.cm-tooltip-autocomplete').count(),0);
  assert.match(await code(),/retur\(\n/);
  assert.doesNotMatch(await code(),/retur\(\)/);
  await page.keyboard.press('Control+Alt+h');
  assert.equal((await code()).split('\n')[0].length,80);

  // Chunk de l'éditeur injoignable : la textarea de repli porte le label « Code C » et enregistre le brouillon.
  const fallbackPage=await browser.newPage({viewport:{width:1440,height:1000}});
  fallbackPage.on('pageerror',error=>errors.push(error.message));
  await fallbackPage.route('**/api/updates',route=>route.fulfill({status:200,contentType:'application/json',body:noUpdate}));
  await fallbackPage.route('**/assets/setup-*.js',route=>route.abort());
  await fallbackPage.goto(server.base);
  await fallbackPage.getByLabel('Ton blaze',{exact:true}).fill(username+'-repli');
  await fallbackPage.getByRole('button',{name:'Entrer'}).click();
  await fallbackPage.getByRole('heading',{name:/^Bonjour /}).waitFor();
  await fallbackPage.getByRole('button',{name:'Apprendre',exact:true}).click();
  await fallbackPage.getByRole('button',{name:'Entraînement'}).click();
  await fallbackPage.getByRole('button',{name:/ft_putnbr/}).first().click();
  await fallbackPage.getByRole('button',{name:/^Libre/}).click();
  const textarea=fallbackPage.locator('textarea[aria-label="Code C"]');
  await textarea.waitFor();
  assert.equal(await fallbackPage.locator('.cm-editor').count(),0);
  assert.match(await textarea.inputValue(),/ft_putnbr/);
  await textarea.fill('/* repli */');
  await textarea.press('Tab');
  await fallbackPage.getByText('Sauvegardé',{exact:true}).first().waitFor();
  const fallbackDraft=(await fallbackPage.evaluate(async()=>fetch('/api/state').then(r=>r.json()))).attempts.find((a:any)=>a.status==='active').code;
  assert.match(fallbackDraft,/^\/\* repli \*\/\t$/);

  assert.deepEqual(errors.filter(message=>!/Failed to fetch dynamically imported module|dynamically imported/.test(message)),[]);
  console.log('E2E éditeur OK : Tab, Ctrl+Entrée, brouillon, en-tête 42, préférences, Vim, Hard sans aides.');
}finally{
  await browser?.close();
  await server.close();
}
