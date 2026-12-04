import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {launchBrowser,readCode} from './browser.js';
import {startTestServer} from './test-server.js';

const username='qa-theme-'+randomUUID().slice(0,8);
const server=await startTestServer();
let browser:Awaited<ReturnType<typeof launchBrowser>>|undefined;
const errors:string[]=[];

try{
  browser=await launchBrowser();
  const page=await browser.newPage({viewport:{width:1440,height:1000}});
  page.on('pageerror',error=>errors.push(error.message));
  // Hermetique : la notice de mise a jour reelle ne doit jamais devancer le lien d'evitement dans l'ordre de tabulation.
  await page.route('**/api/updates',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({
    currentVersion:'0.1.0',latestVersion:'0.1.0',available:false,supported:true,cachedUntil:Date.now()+1000,
  })}));
  const attr=(name:string)=>page.evaluate(n=>document.documentElement.getAttribute(n),name);
  const hash=()=>page.evaluate(()=>window.location.hash);

  // Thème : Mocha par défaut, posé avant le rendu (écran de connexion compris).
  await page.goto(server.base);
  await page.getByLabel('Ton blaze',{exact:true}).waitFor();
  assert.equal(await attr('data-theme'),'mocha');
  assert.equal(await page.evaluate(()=>document.querySelector('meta[name="theme-color"]')?.getAttribute('content')),'#1e1e2e');
  await page.getByLabel('Ton blaze',{exact:true}).fill(username);
  await page.getByRole('button',{name:'Entrer'}).click();
  await page.getByRole('heading',{name:'Bonjour '+username+'.'}).waitFor();
  assert.equal(await attr('data-theme'),'mocha');
  assert.equal(await hash(),'#/maintenant');
  assert.equal(await page.title(),'Maintenant — Ft_Next');

  // Changement immédiat depuis Compte et réglages, mémorisé après rechargement.
  await page.getByRole('button',{name:'Compte et réglages'}).click();
  assert.equal(await hash(),'#/compte');
  await page.getByRole('radio',{name:'Catppuccin Latte'}).check();
  assert.equal(await attr('data-theme'),'latte');
  assert.equal(await page.evaluate(()=>localStorage.getItem('ft-next:theme')),'latte');
  assert.equal(await page.evaluate(()=>document.querySelector('meta[name="theme-color"]')?.getAttribute('content')),'#eff1f5');
  assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).backgroundColor),'rgb(239, 241, 245)');
  await page.reload();
  await page.getByRole('heading',{name:'Compte et réglages'}).waitFor();
  assert.equal(await attr('data-theme'),'latte');

  // Sans le bundle JS (chargement lent ou bloqué), le script d'init suffit à éviter le flash.
  await page.route('**/assets/*.js',route=>route.abort());
  await page.reload();
  assert.equal(await attr('data-theme'),'latte');
  await page.unroute('**/assets/*.js');
  await page.reload();
  await page.getByRole('heading',{name:'Compte et réglages'}).waitFor();
  await page.getByRole('radio',{name:'Catppuccin Mocha'}).check();
  assert.equal(await attr('data-theme'),'mocha');

  // Navigation par hash : fil d'Ariane cliquable, bouton Retour, position conservée.
  await page.getByRole('button',{name:'Apprendre',exact:true}).click();
  assert.equal(await hash(),'#/apprendre/entrainement');
  const crumbs=page.getByRole('navigation',{name:'Fil d’Ariane'});
  assert.deepEqual(await crumbs.getByRole('listitem').allTextContents(),['Apprendre','Entraînement']);
  assert.equal(await page.getByRole('button',{name:'Entraînement'}).getAttribute('aria-current'),'page');
  await page.getByRole('button',{name:'Leçons',exact:true}).click();
  await page.getByRole('button',{name:/Division, modulo et affichage/}).click();
  await page.getByText('int zero = 0;',{exact:true}).waitFor();
  assert.equal(await hash(),'#/apprendre/lecons/numbers');
  assert.deepEqual(await crumbs.getByRole('listitem').allTextContents(),['Apprendre','Leçons','Division, modulo et affichage']);
  assert.equal(await crumbs.locator('[aria-current=page]').textContent(),'Division, modulo et affichage');
  assert.equal(await page.getByRole('button',{name:'Leçons',exact:true}).getAttribute('aria-current'),'page');
  await page.reload();
  await page.getByText('int zero = 0;',{exact:true}).waitFor();
  await page.goBack();
  await page.getByRole('button',{name:/Division, modulo et affichage/}).waitFor();
  assert.equal(await hash(),'#/apprendre/lecons');
  await page.goForward();
  await page.getByText('int zero = 0;',{exact:true}).waitFor();
  await crumbs.getByRole('link',{name:'Leçons'}).click();
  await page.getByRole('button',{name:/Division, modulo et affichage/}).waitFor();

  // Fiche d'exercice depuis l'Entraînement, puis Échap pour revenir.
  await page.getByRole('button',{name:'Entraînement'}).click();
  await page.getByRole('button',{name:/ft_putnbr/}).first().click();
  await page.getByRole('heading',{name:'ft_putnbr',exact:true}).waitFor();
  assert.deepEqual(await crumbs.getByRole('listitem').allTextContents(),['Apprendre','Entraînement','ft_putnbr']);
  assert.equal(await page.title(),'ft_putnbr · Entraînement · Apprendre — Ft_Next');
  await page.keyboard.press('Escape');
  await page.getByRole('button',{name:'Choisir pour moi'}).waitFor();
  assert.equal(await hash(),'#/apprendre/entrainement');
  await page.goto(server.base+'/#/apprendre/recommandee');
  await page.getByRole('button',{name:'Tirer au hasard'}).waitFor();
  assert.equal(await hash(),'#/apprendre/entrainement');
  await page.goto(server.base+'/#/nimporte-quoi');
  await page.getByRole('heading',{name:'Bonjour '+username+'.'}).waitFor();
  assert.equal(await hash(),'#/maintenant');

  // Atelier : le code tapé survit à Retour puis Avant (brouillon ni perdu ni écrasé par un état périmé).
  await page.getByRole('button',{name:'Apprendre',exact:true}).click();
  await page.getByRole('button',{name:'Entraînement'}).click();
  await page.getByRole('button',{name:/ft_putnbr/}).first().click();
  await page.getByRole('button',{name:/^Libre/}).click();
  const editor=page.getByLabel('Code C');
  await editor.waitFor();
  const entrainement='#/apprendre/entrainement';
  const typed='/* brouillon e2e '+randomUUID().slice(0,6)+' */\n';
  await editor.fill(typed);
  await page.goBack();
  await page.getByRole('heading',{name:'ft_putnbr',exact:true}).waitFor();
  await page.goForward();
  await editor.waitFor();
  assert.equal(await readCode(editor),typed);
  await page.getByText('Sauvegardé',{exact:true}).first().waitFor();
  const draft=async()=>(await page.evaluate(async()=>fetch('/api/state').then(r=>r.json()))).attempts.find((a:any)=>a.status==='active').code;
  assert.equal(await draft(),typed);
  // Quitter l'atelier revient au contexte sans empiler : Retour du navigateur ne le rouvre pas.
  await page.getByRole('button',{name:/Quitter l’atelier/}).click();
  await page.getByRole('button',{name:'Choisir pour moi'}).waitFor();
  assert.equal(await hash(),entrainement);
  await page.goBack();
  assert.ok(!(await hash()).includes('/tentative/'),await hash());
  await page.goto(server.base+'/#/maintenant');
  await page.getByRole('heading',{name:'Bonjour '+username+'.'}).waitFor();
  assert.equal(await draft(),typed);

  // Raccourcis : Alt+chiffre (event.code), aide, ignorés dans un champ.
  await page.keyboard.press('Alt+Digit3');
  await page.getByRole('heading',{name:/Simuler/}).waitFor();
  assert.equal(await hash(),'#/simuler');
  await page.keyboard.press('Alt+Digit2');
  await page.getByRole('button',{name:'Choisir pour moi'}).waitFor();
  await page.getByLabel('Rechercher un exercice').focus();
  await page.keyboard.press('Alt+Digit1');
  assert.equal(await hash(),'#/apprendre/entrainement');
  await page.locator('header.topbar').click({position:{x:700,y:8}});
  await page.keyboard.press('/');
  assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute('aria-label')),'Rechercher un exercice');
  await page.getByLabel('Rechercher un exercice').blur();
  await page.keyboard.press('Shift+?');
  await page.getByRole('heading',{name:'Raccourcis clavier'}).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('heading',{name:'Raccourcis clavier'}).waitFor({state:'hidden'});

  // Accessibilité : le lien d'évitement est le premier élément focusable, mène au contenu sans changer le hash,
  // et un changement de route donne le focus au titre de la page.
  assert.deepEqual(await page.evaluate(()=>{
    const focusable=Array.from(document.querySelector('.shell')?.querySelectorAll('a[href],button,input,select,textarea,[tabindex]:not([tabindex="-1"])')??[]);
    return [focusable[0]?.className,focusable[0]?.textContent?.trim()];
  }),['skip-link','Aller au contenu']);
  await page.evaluate(()=>{(document.activeElement as HTMLElement|null)?.blur?.();document.body.focus();});
  for(let i=0;i<3;i++){
    await page.keyboard.press('Tab');
    if(await page.evaluate(()=>document.activeElement!==document.body))break;
  }
  assert.equal(await page.evaluate(()=>document.activeElement?.className),'skip-link');
  assert.equal(await page.evaluate(()=>document.activeElement?.textContent?.trim()),'Aller au contenu');
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(()=>document.activeElement?.id),'contenu');
  assert.equal(await hash(),'#/apprendre/entrainement');
  await page.getByRole('button',{name:'Progrès',exact:true}).click();
  await page.waitForFunction(()=>document.activeElement?.tagName==='H1');
  assert.equal(await page.evaluate(()=>document.activeElement?.textContent?.trim()),'Ton parcours.');

  // Mobile : Compte et réglages reste accessible.
  await page.setViewportSize({width:420,height:900});
  await page.getByRole('button',{name:'Compte et réglages'}).click();
  await page.getByRole('heading',{name:'Compte et réglages'}).waitFor();
  await page.setViewportSize({width:1440,height:1000});

  // Le bouton Quitter n'existe que si le lancement le permet (absent en test).
  assert.equal(await page.getByRole('button',{name:'Quitter Ft_Next'}).count(),0);
  assert.equal(await page.locator('[inert]').count(),0);

  // Indicateur de mise à jour dans l'en-tête, sans changer le flux de la notice.
  const second=await browser.newPage({viewport:{width:1440,height:1000}});
  second.on('pageerror',error=>errors.push(error.message));
  await second.route('**/api/updates',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({
    currentVersion:'0.1.0',latestVersion:'0.2.0',releaseUrl:'https://github.com/Eldayia/ft_next/releases/tag/v0.2.0',available:true,supported:true,offerId:'e2e-offer',cachedUntil:Date.now()+1000,
  })}));
  await second.route('**/api/health',async route=>{
    const response=await route.fetch();
    route.fulfill({response,json:{...await response.json(),canQuit:true}});
  });
  await second.route('**/api/app/quit',route=>route.fulfill({status:202,contentType:'application/json',body:'{"ok":true}'}));
  await second.goto(server.base);
  await second.getByLabel('Ton blaze',{exact:true}).fill(username);
  await second.getByRole('button',{name:'Entrer'}).click();
  await second.getByRole('heading',{name:'Bonjour '+username+'.'}).waitFor();
  const indicator=second.getByRole('button',{name:/^Mise à jour 0\.2\.0/});
  await indicator.waitFor();
  assert.equal(await second.getByRole('region',{name:'Mise à jour de Ft_Next'}).count(),1);
  await indicator.click();
  assert.equal(await second.evaluate(()=>document.activeElement?.id),'update-notice');
  await second.getByRole('button',{name:'Mettre à jour',exact:true}).waitFor();
  await second.locator('header.topbar').click({position:{x:700,y:8}});
  await second.keyboard.press('Alt+KeyU');
  assert.equal(await second.evaluate(()=>document.activeElement?.id),'update-notice');

  // Quitter : confirmation en ligne, puis écran d'arrêt.
  await second.getByRole('button',{name:'Quitter Ft_Next'}).click();
  await second.getByRole('group',{name:'Confirmation de l’arrêt'}).waitFor();
  await second.getByRole('button',{name:'Annuler'}).click();
  await second.getByRole('button',{name:'Quitter Ft_Next'}).click();
  await second.getByRole('button',{name:'Confirmer l’arrêt'}).click();
  await second.getByRole('heading',{name:'Ft_Next est arrêté.'}).waitFor();
  await second.getByText('Tu peux fermer cet onglet.').waitFor();

  // Une session non terminée garde la priorité sur l'adresse, et le fil d'Ariane n'y est plus cliquable.
  await page.evaluate(async()=>{
    const attempts=await fetch('/api/state').then(r=>r.json()).then(d=>d.attempts.filter((a:any)=>a.status==='active'));
    for(const a of attempts)await fetch('/api/attempts/'+a.id+'/finish',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({abandon:true})});
    const r=await fetch('/api/sessions',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({kind:'sprint'})});
    if(!r.ok)throw new Error('sessions '+r.status);
  });
  await page.goto(server.base+'/#/progres');
  await page.reload();
  await page.getByText(/SPRINT · /).waitFor();
  await page.waitForFunction(()=>window.location.hash.includes('/session/'));
  assert.match(await hash(),/^#\/apprendre\/sprint\/session\//);
  assert.equal(await crumbs.getByRole('link').count(),0);
  await page.evaluate(()=>{window.location.hash='#/progres';});
  await page.waitForFunction(()=>window.location.hash.includes('/session/'));

  assert.deepEqual(errors,[]);
  console.log('E2E thème/navigation OK : Mocha par défaut, Latte persistant sans JS, hash, fil d’Ariane, raccourcis, indicateur de mise à jour, quitter.');
}finally{
  await browser?.close();
  await server.close();
}
