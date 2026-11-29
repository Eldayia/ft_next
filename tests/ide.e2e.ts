import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,readdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {launchBrowser,readCode} from './browser.js';
import {startTestServer} from './test-server.js';

const username='qa-ide-'+randomUUID().slice(0,8);
const scratch=mkdtempSync(path.join(os.tmpdir(),'ft-next-ide-'));
const log=path.join(scratch,'fake-editor.log');
const fixture=path.resolve(import.meta.dirname,'fixtures/fake-editor.mjs');
const server=await startTestServer({env:{FAKE_EDITOR_LOG:log}});
let browser:Awaited<ReturnType<typeof launchBrowser>>|undefined;
const errors:string[]=[];

try{
  assert.ok(server.workspaceDir.startsWith(os.tmpdir()),'les rendus de test doivent rester hors du vrai dossier personnel');
  writeFileSync(server.editorConfig,JSON.stringify({version:1,custom:{label:'Faux éditeur',argv:[process.execPath,fixture,'{file}'],terminal:false}}),{mode:0o600});
  browser=await launchBrowser();
  const context=await browser.newContext({viewport:{width:1440,height:1000}});
  const page=await context.newPage();
  page.on('pageerror',error=>errors.push(error.message));
  const editor=page.getByLabel('Code C',{exact:true});
  const state=()=>page.evaluate(async()=>fetch('/api/state').then(r=>r.json())) as Promise<any>;
  const active=async()=>(await state()).attempts.find((a:any)=>a.status==='active');
  const eventually=async(check:()=>Promise<boolean>|boolean,what:string,timeout=8000)=>{
    const end=Date.now()+timeout;
    while(Date.now()<end){if(await check())return;await page.waitForTimeout(150);}
    assert.fail('Délai dépassé : '+what);
  };

  await page.goto(server.base);
  await page.getByLabel('Ton blaze',{exact:true}).fill(username);
  await page.getByRole('button',{name:'Entrer'}).click();
  await page.getByRole('heading',{name:'Bonjour '+username+'.'}).waitFor();
  await page.getByRole('button',{name:'Apprendre',exact:true}).click();
  await page.getByRole('button',{name:'Entraînement'}).click();
  await page.getByRole('button',{name:/ft_putnbr/}).first().click();
  await page.getByRole('button',{name:/^Libre/}).click();
  await editor.waitFor();
  const attemptId=(await active()).id as string;
  const workspace=()=>page.evaluate(async(id)=>fetch('/api/attempts/'+id+'/workspace').then(r=>r.json()),attemptId) as Promise<any>;

  // Activer : l'éditeur factice est lancé avec le fichier, ajoute une ligne, et l'app la reçoit.
  await page.getByRole('button',{name:'Ouvrir dans mon IDE'}).click();
  await page.getByLabel('Éditeur à ouvrir').selectOption('custom');
  await page.getByRole('button',{name:'Activer et ouvrir'}).click();
  await page.getByText('Le fichier sur disque fait foi.').waitFor();
  const info=await workspace();
  assert.equal(info.mode,'ide');
  assert.ok(info.file.startsWith(server.workspaceDir),info.file);
  assert.equal(path.basename(info.file),'ft_putnbr.c');
  await eventually(()=>{try{return readFileSync(log,'utf8').includes(info.file);}catch{return false;}},'argv du faux éditeur');
  await eventually(async()=>(await readCode(editor)).includes('édité par le faux éditeur'),'contenu du faux éditeur dans l’app');
  assert.equal(await editor.getAttribute('contenteditable'),'true');
  assert.equal(await editor.getAttribute('aria-readonly'),'true');
  assert.equal(await page.getByLabel('Chemin du fichier sur disque').inputValue(),info.file);
  assert.ok(readdirSync(path.dirname(info.file)).includes('Makefile'));

  // Lecture seule réelle : Tab, frappes et suppressions ne changent rien, ni en mode standard ni sous Emacs (C-k, C-w, C-y).
  const frozen=await readCode(editor);
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Tab');
  await page.keyboard.type('ZZZ');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Delete');
  assert.equal(await readCode(editor),frozen);
  await page.evaluate(()=>localStorage.setItem('ft-next:editor',JSON.stringify({keymap:'emacs'})));
  await page.reload();
  await editor.waitFor();
  await page.waitForTimeout(1000);
  await editor.click();
  await page.keyboard.press('Control+Home');
  for(const chord of ['Control+k','Control+y','Control+w','Control+d'])await page.keyboard.press(chord);
  await page.keyboard.type('EMACS');
  assert.equal(await readCode(editor),frozen);
  await page.evaluate(()=>localStorage.removeItem('ft-next:editor'));
  await page.reload();
  await editor.waitFor();

  // Le disque fait foi : une modification externe apparaît dans l'app, /draft refuse en mode IDE.
  writeFileSync(info.file,'/* depuis le disque */\n');
  await eventually(async()=>(await readCode(editor))==='/* depuis le disque */\n','synchronisation de 2 s');
  const draft=await page.evaluate(async id=>{const r=await fetch('/api/attempts/'+id+'/draft',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code:'x'})});return {status:r.status,body:await r.json()};},attemptId);
  assert.equal(draft.status,409);
  assert.equal(draft.body.error,'IDE_MODE');

  // Compiler relit le disque (le runner n'est pas joignable ici : l'échec de compilation est attendu, le code est déjà importé).
  writeFileSync(info.file,'/* disque avant compilation */\n');
  await page.getByRole('button',{name:'Compiler et tester'}).click();
  await eventually(async()=>(await active()).code==='/* disque avant compilation */\n','/run lit le disque');
  await eventually(async()=>!(await page.getByRole('button',{name:'Compilation…'}).count()),'fin de la compilation');

  // Désactiver : import final du disque, l'éditeur intégré redevient modifiable.
  writeFileSync(info.file,'/* import final */\n');
  await page.getByRole('button',{name:'Revenir à l’éditeur intégré'}).click();
  await eventually(async()=>(await readCode(editor))==='/* import final */\n','import final');
  await eventually(async()=>(await editor.getAttribute('contenteditable'))==='true'&&(await editor.getAttribute('aria-readonly'))===null,'éditeur modifiable');
  assert.equal((await workspace()).mode,'app');
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('/* app */');
  await page.getByText('Sauvegardé',{exact:true}).first().waitFor();
  assert.match((await active()).code,/\/\* app \*\//);

  // Deux onglets : l'onglet B active le mode IDE, A l'apprend à sa première sauvegarde, puis B quitte le mode IDE.
  const tabB=await context.newPage();
  tabB.on('pageerror',error=>errors.push(error.message));
  await tabB.goto(page.url());
  const editorB=tabB.getByLabel('Code C',{exact:true});
  await editorB.waitFor();
  await tabB.getByRole('button',{name:'Ouvrir dans mon IDE'}).click();
  await tabB.getByRole('button',{name:'Activer sans ouvrir'}).click();
  await tabB.getByText('Le fichier sur disque fait foi.').waitFor();
  await page.bringToFront();
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('/* perdu */');
  await page.getByText('Cet atelier est passé en mode IDE depuis un autre onglet.').waitFor();
  await eventually(async()=>(await readCode(editor))===readFileSync(info.file,'utf8'),'contenu affiché = disque après adoption du mode IDE');
  assert.doesNotMatch(await readCode(editor),/perdu/);
  assert.equal(await editor.getAttribute('aria-readonly'),'true');
  await tabB.getByRole('button',{name:'Revenir à l’éditeur intégré'}).click();
  await eventually(async()=>(await workspace()).mode==='app','B a quitté le mode IDE');
  await page.bringToFront();
  await eventually(async()=>(await editor.getAttribute('aria-readonly'))===null,'A redevient modifiable');
  assert.equal(await readCode(editor),(await active()).code);
  await tabB.close();

  // Conflit : le disque a changé de son côté, l'app du sien. « Garder l'app » sauvegarde l'ancien fichier en .bak.
  writeFileSync(info.file,'/* version du disque en conflit */\n');
  await page.getByRole('button',{name:'Ouvrir dans mon IDE'}).click();
  await page.getByRole('button',{name:'Activer sans ouvrir'}).click();
  await page.getByText('Un fichier différent existe déjà sur le disque.').waitFor();
  await page.getByRole('button',{name:'Garder la version de l’application'}).click();
  await page.getByText('Le fichier sur disque fait foi.').waitFor();
  const folder=path.dirname(info.file);
  const backups=readdirSync(folder).filter(name=>name.includes('.ft_next-')&&name.endsWith('.bak'));
  assert.equal(backups.length,1,readdirSync(folder).join(','));
  assert.equal(readFileSync(path.join(folder,backups[0]),'utf8'),'/* version du disque en conflit */\n');
  assert.match(readFileSync(info.file,'utf8'),/\/\* app \*\//);

  // Conflit résolu dans l'autre sens : « Garder le fichier du disque » l'importe.
  await page.getByRole('button',{name:'Revenir à l’éditeur intégré'}).click();
  await eventually(async()=>(await workspace()).mode==='app','retour à l’éditeur intégré');
  writeFileSync(info.file,'/* le disque gagne */\n');
  await page.getByRole('button',{name:'Ouvrir dans mon IDE'}).click();
  await page.getByRole('button',{name:'Activer sans ouvrir'}).click();
  const appBefore=(await active()).code as string;
  await page.getByRole('button',{name:'Garder le fichier du disque'}).click();
  await eventually(async()=>(await readCode(editor))==='/* le disque gagne */\n','import du fichier du disque');
  assert.equal((await active()).code,'/* le disque gagne */\n');
  const appBackups=readdirSync(folder).filter(name=>name.includes('.ft_next-app-')&&name.endsWith('.bak'));
  assert.equal(appBackups.length,1,readdirSync(folder).join(','));
  assert.equal(readFileSync(path.join(folder,appBackups[0]),'utf8'),appBefore);
  assert.equal((await workspace()).mode,'ide');

  // Terminer sans réussite fonctionne depuis le mode IDE.
  await page.getByRole('button',{name:/Terminer sans réussite/}).click();
  await page.getByText('Tentative enregistrée').first().waitFor();

  // Nettoyage depuis Compte : le fichier synchronisé disparaît, la sauvegarde .bak reste.
  await page.getByRole('button',{name:'Compte et réglages'}).click();
  await page.getByRole('heading',{name:'IDE externe'}).waitFor();
  await page.getByText('Faux éditeur',{exact:false}).first().waitFor();
  await page.getByRole('button',{name:'Nettoyer les dossiers terminés'}).click();
  await page.getByText(/conservé\(s\)/).waitFor();
  assert.ok(readdirSync(folder).includes(backups[0]),'la sauvegarde .bak est conservée');

  assert.deepEqual(errors,[]);
  console.log('E2E IDE OK : activation, faux éditeur, synchronisation, /draft 409, /run sur disque, conflit .bak, import, nettoyage.');
}finally{
  await browser?.close();
  await server.close();
  rmSync(scratch,{recursive:true,force:true});
}
