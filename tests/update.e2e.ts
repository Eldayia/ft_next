import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {extname,resolve,sep} from 'node:path';
import type {Page} from '@playwright/test';
import {exerciseById} from '../content/exercises.js';
import {launchBrowser,readCode} from './browser.js';
import {preparedUpdateKey} from '../src/ui/update-notice.js';

// Serve only the built UI. Every API is mocked: no database, release download or installation.
const root=resolve('dist');
const http=createServer(async(req,res)=>{
  try{
    const pathname=new URL(req.url??'/','http://localhost').pathname;
    const file=resolve(root,pathname==='/'?'index.html':'.'+pathname);
    if(!file.startsWith(root+sep))throw new Error('invalid path');
    const content=await readFile(file);
    res.setHeader('Content-Type',({'.js':'text/javascript','.css':'text/css','.html':'text/html','.svg':'image/svg+xml'} as Record<string,string>)[extname(file)]??'application/octet-stream');
    res.end(content);
  }catch{res.statusCode=404;res.end();}
});
await new Promise<void>(resolve=>http.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+(http.address() as import('node:net').AddressInfo).port;
const browser=await launchBrowser();
const release='https://github.com/Eldayia/ft_next/releases/tag/v0.2.0';
type Options={supported?:boolean;loggedIn?:boolean;phases?:string[];failDraft?:boolean;prepareError?:string;mode?:'simulation';offline?:boolean;noCoordination?:boolean;rollback?:boolean;applyError?:string;healthNeverSwitch?:boolean;activeJob?:boolean;expiredOffer?:boolean};

async function harness(options:Options={}){
  const context=await browser.newContext({viewport:{width:1440,height:1000}});
  if(options.noCoordination)await context.addInitScript(()=>Object.defineProperty(navigator,'locks',{value:undefined}));
  const errors:string[]=[];
  const drafts:string[]=[];
  let applies=0,prepares=0,healthAfterApply=0,reloads=0,jobPoll=0;
  let controls=0,capability='';
  let applyingJob=false;
  let jobCreated=options.activeJob??false;
  let draftGate:Promise<void>|undefined,releaseDraft:()=>void=()=>{};
  let draftStarted:()=>void=()=>{};
  const draftSeen=new Promise<void>(resolve=>{draftStarted=resolve;});
  let releaseRun:()=>void=()=>{},runStarted:()=>void=()=>{};
  const runGate=new Promise<void>(resolve=>{releaseRun=resolve;});
  const runSeen=new Promise<void>(resolve=>{runStarted=resolve;});
  let attempt:any;
  const source=exerciseById('ft_putnbr');
  const exercise={...source,tests:source.testCases,hiddenCount:0,available:true,color:'gray',normalTimeTarget:120,hardTimeTarget:120};
  context.on('page',page=>{
    page.on('pageerror',error=>errors.push(error.message));
    page.on('framenavigated',frame=>{if(frame===page.mainFrame()&&frame.url().startsWith(base))reloads++;});
  });
  await context.route('**/api/**',async route=>{
    const request=route.request(),path=new URL(request.url()).pathname;
    if(options.offline&&path==='/api/updates'){await route.abort('internetdisconnected');return;}
    let status=200,body:any={};
    if(path==='/api/auth/me')body={user:options.loggedIn===false?null:{id:'user',username:'Nova'}};
    else if(path==='/api/updates')body={
      currentVersion:applies&&!options.rollback?'0.2.0':'0.1.0',latestVersion:options.expiredOffer?undefined:'0.2.0',available:!options.expiredOffer&&(!applies||options.rollback),
      releaseUrl:release,supported:options.supported!==false,unsupportedReason:'SOURCE_CHECKOUT',
      offerId:options.expiredOffer?undefined:'offer',cachedUntil:Date.now()+60_000,
      activeJob:jobCreated?{id:'job',targetVersion:'0.2.0',phase:applyingJob?(options.rollback?'rolled-back':'committed'):'staged'}:undefined,
    };
    else if(path==='/api/updates/control'){capability='memory-capability-'+(++controls);body={token:capability};}
    else if(path==='/api/updates/prepare'){
      prepares++;
      assert.deepEqual(request.postDataJSON(),{offerId:'offer'});
      assert.equal(request.headers()['x-ft-next-update-token'],capability);
      if(options.prepareError){status=409;body={code:options.prepareError};}
      else{jobCreated=true;applyingJob=false;status=202;body={jobId:'job'};}
    }else if(path==='/api/updates/jobs/job'){
      const phases=options.phases??['staged'];
      body={id:'job',targetVersion:'0.2.0',phase:applyingJob?(options.rollback?'rolled-back':'checking'):phases[Math.min(jobPoll++,phases.length-1)],downloadedBytes:1024,totalBytes:2048,errorCode:'TEST_FAILURE'};
    }else if(path==='/api/updates/apply'){
      assert.deepEqual(request.postDataJSON(),{jobId:'job'});
      assert.equal(request.headers()['x-ft-next-update-token'],capability);
      if(options.applyError){status=409;body={code:options.applyError};}
      else{applyingJob=true;applies++;body={};status=202;}
    }else if(path==='/api/health'){
      if(applies)healthAfterApply++;
      // Neither a new version on the old instance nor an old version on a new instance suffices.
      body={app:'Ft_Next',status:'ok',version:1,appVersion:applies&&!options.rollback&&!options.healthNeverSwitch&&healthAfterApply!==2?'0.2.0':'0.1.0',instanceId:applies&&!options.healthNeverSwitch&&(options.rollback||healthAfterApply>=2)?'new-instance-'+applies:'old-instance'};
    }else if(path==='/api/state')body={
      serverNow:Date.now(),sessions:[],attempts:attempt?[attempt]:[],
      catalog:[exercise],recommendation:{exerciseId:exercise.id,mode:options.mode??'free',reasonText:'Un exercice utile.'},
      skills:[],profile:{targetDate:null},progress:{solid:0,total:1,uncertainty:.8},
    };
    else if(path==='/api/attempts'){
      const mode=request.postDataJSON().mode;
      attempt={id:'attempt',exerciseId:exercise.id,mode,status:'active',code:'/* brouillon */',runs:[],helpLevel:0,startedAt:new Date().toISOString(),timeTargetSeconds:mode==='free'?null:120};
      body={attempt};
    }else if(path==='/api/attempts/attempt/draft'){
      drafts.push(request.postDataJSON().code);
      draftStarted();
      if(draftGate)await draftGate;
      if(options.failDraft){status=500;body={error:'Sauvegarde refusée pour le test'};}
      else{if(attempt)attempt.code=request.postDataJSON().code;body={finished:false};}
    }else if(path==='/api/attempts/attempt/run'){runStarted();await runGate;body={};}
    else{status=404;body={error:'API inattendue : '+path};}
    await route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
  });
  const page=await context.newPage();
  await page.goto(base);
  await page.getByRole('button',{name:/^(Mettre à jour|Reprendre la mise à jour)$/}).waitFor({state:options.supported===false||options.noCoordination?'hidden':'visible'});
  if(options.loggedIn===false)await page.getByRole('heading',{name:'Bienvenue.'}).waitFor();
  else await page.getByRole('heading',{name:'Bonjour Nova.'}).waitFor();
  return {
    page,context,options,drafts,errors,draftSeen,runSeen,releaseRun,
    get applies(){return applies;},get prepares(){return prepares;},get healthAfterApply(){return healthAfterApply;},get reloads(){return reloads;},
    get controls(){return controls;},
    holdDraft(){draftGate=new Promise<void>(resolve=>{releaseDraft=resolve;});},
    releaseDraft(){releaseDraft();draftGate=undefined;},
    async close(){releaseDraft();releaseRun();await context.close();assert.deepEqual(errors,[]);},
  };
}
async function confirm(page:Page){
  await page.getByRole('button',{name:/^(Mettre à jour|Reprendre la mise à jour)$/}).click();
  await page.getByRole('group',{name:'Consentement à la mise à jour'}).getByText(/redémarrera Ft_Next/).waitFor();
  await page.getByRole('button',{name:'Confirmer et redémarrer'}).click();
}
async function openEditor(page:Page,mode='Libre'){
  if(mode==='Libre')await page.getByRole('button',{name:'Commencer',exact:false}).click();
  else{
    await page.getByRole('button',{name:'Voir l’exercice',exact:true}).click();
    await page.getByRole('button',{name:mode+' ',exact:false}).click();
  }
  await page.getByLabel('Code C',{exact:true}).waitFor();
}

try{
  {
    const h=await harness({loggedIn:false,phases:['downloading','verifying','extracting','staged']});
    try{
      const link=h.page.getByRole('link',{name:'Notes de version →'});
      assert.equal(await link.getAttribute('href'),release);
      assert.equal(await link.getAttribute('rel'),'noopener noreferrer');
      await h.page.getByRole('button',{name:'Mettre à jour',exact:true}).click();
      assert.equal(h.prepares,0);assert.equal(h.applies,0);
      await h.page.getByText(/Tes profils et ta progression seront conservés/).waitFor();
      await h.page.getByRole('button',{name:'Plus tard'}).click();
      assert.equal(h.prepares,0);
      await confirm(h.page);
      await h.page.getByRole('progressbar',{name:'Téléchargement de la mise à jour'}).waitFor();
      await h.page.getByText('Vérification de la mise à jour…',{exact:true}).waitFor();
      await h.page.getByText('Préparation des fichiers…',{exact:true}).waitFor();
      await h.page.getByRole('region',{name:'Mise à jour de Ft_Next'}).waitFor({state:'hidden'});
      assert.equal(h.applies,1);assert.equal(h.healthAfterApply,3);assert.equal(h.reloads,2);
      console.log('E2E update OK : consentement explicite au login, progression, nouvelle instance ET version avant reload.');
    }finally{await h.close();}
  }
  {
    const h=await harness({activeJob:true,expiredOffer:true});
    try{
      await h.page.getByRole('button',{name:'Reprendre la mise à jour',exact:true}).waitFor();
      await h.page.evaluate(key=>localStorage.removeItem(key),preparedUpdateKey);
      await h.page.reload();
      await h.page.getByRole('button',{name:'Reprendre la mise à jour',exact:true}).waitFor();
      assert.equal(h.prepares,0);assert.equal(h.applies,0);
      await confirm(h.page);
      await h.page.getByRole('region',{name:'Mise à jour de Ft_Next'}).waitFor({state:'hidden'});
      assert.equal(h.prepares,0);assert.equal(h.applies,1);
      console.log('E2E update OK : découverte activeJob sans cache local ni offre valide, reprise consentie sans nouveau prepare.');
    }finally{await h.close();}
  }
  {
    const h=await harness();
    try{
      const observer=await h.context.newPage();
      await observer.goto(base);
      await observer.getByRole('heading',{name:'Bonjour Nova.'}).waitFor();
      await openEditor(h.page);
      h.holdDraft();
      await h.page.getByLabel('Code C',{exact:true}).fill('/* tout dernier brouillon */');
      await confirm(h.page);
      await h.draftSeen;
      await h.page.locator('[inert]').waitFor();
      assert.equal(h.applies,0);
      assert.equal(h.drafts.at(-1),'/* tout dernier brouillon */');
      // A tab opened during the barrier cannot become an unacknowledged editor.
      const newcomer=await h.context.newPage();
      await newcomer.goto(base);
      await newcomer.locator('[inert]').waitFor();
      h.releaseDraft();
      await h.page.getByRole('region',{name:'Mise à jour de Ft_Next'}).waitFor({state:'hidden'});
      await observer.getByRole('region',{name:'Mise à jour de Ft_Next'}).waitFor({state:'hidden'});
      await newcomer.locator('[inert]').waitFor({state:'hidden'});
      assert.equal(h.applies,1);
      console.log('E2E update OK : flush attendu avant apply, ACK et reload des autres onglets, nouvel onglet en attente.');
    }finally{await h.close();}
  }
  {
    const h=await harness({failDraft:true});
    try{
      await openEditor(h.page);
      await h.page.getByLabel('Code C',{exact:true}).fill('/* ne pas perdre */');
      await confirm(h.page);
      await h.page.getByRole('alert').filter({hasText:'Sauvegarde refusée'}).waitFor();
      assert.equal(h.applies,0);
      assert.equal(await h.page.locator('[inert]').count(),0);
      assert.equal(await readCode(h.page.getByLabel('Code C',{exact:true})),'/* ne pas perdre */');
      h.options.failDraft=false;
      await h.page.getByRole('button',{name:'Réessayer la mise à jour'}).click();
      await h.page.getByRole('button',{name:'Confirmer et redémarrer'}).click();
      await h.page.getByRole('region',{name:'Mise à jour de Ft_Next'}).waitFor({state:'hidden'});
      assert.equal(h.prepares,1);assert.equal(h.applies,1);
      console.log('E2E update OK : échec sauvegarde sans apply, retry de la préparation conservée.');
    }finally{await h.close();}
  }
  {
    const h=await harness({failDraft:true});
    try{
      await openEditor(h.page);
      await confirm(h.page);
      await h.page.getByRole('alert').filter({hasText:'Sauvegarde refusée'}).waitFor();
      const stored=await h.page.evaluate(key=>localStorage.getItem(key),preparedUpdateKey);
      assert.deepEqual(JSON.parse(stored!),{jobId:'job',targetVersion:'0.2.0'});
      h.options.failDraft=false;
      await h.page.close();
      const reopened=await h.context.newPage();
      await reopened.goto(base);
      await reopened.getByText(/Une préparation est déjà enregistrée/).waitFor();
      assert.equal(h.applies,0);
      await confirm(reopened);
      await reopened.getByRole('region',{name:'Mise à jour de Ft_Next'}).waitFor({state:'hidden'});
      assert.equal(h.prepares,1);assert.equal(h.applies,1);assert.equal(h.controls,3);
      assert.equal(await reopened.evaluate(key=>localStorage.getItem(key),preparedUpdateKey),null);
      console.log('E2E update OK : fermeture après staged, reprise consentie sans retéléchargement ni token persisté.');
    }finally{await h.close();}
  }
  {
    const h=await harness();
    try{
      const peer=await h.context.newPage();
      await peer.goto(base);
      await openEditor(peer,'Hard');
      await confirm(h.page);
      await h.page.getByRole('alert').filter({hasText:'Mise à jour reportée'}).waitFor();
      assert.equal(h.applies,0);
      assert.equal(await peer.locator('[inert]').count(),0);
      console.log('E2E update OK : activité Hard dans un autre onglet bloque apply.');
    }finally{await h.close();}
  }
  {
    const h=await harness();
    try{
      const peer=await h.context.newPage();
      await peer.goto(base);
      await openEditor(peer);
      await confirm(h.page);
      await h.page.getByRole('alert').filter({hasText:'Un atelier est ouvert dans un autre onglet'}).waitFor();
      assert.equal(h.applies,0);
      console.log('E2E update OK : atelier libre dans un autre onglet reporté pour éviter la coédition de brouillons.');
    }finally{await h.close();}
  }
  {
    const h=await harness({mode:'simulation'});
    try{
      await openEditor(h.page);
      await confirm(h.page);
      await h.page.getByRole('alert').filter({hasText:'Mise à jour reportée'}).waitFor();
      assert.equal(h.applies,0);
      console.log('E2E update OK : simulation chronométrée bloque apply.');
    }finally{await h.close();}
  }
  {
    const h=await harness({noCoordination:true});
    try{
      await h.page.getByText(/Ce navigateur ne permet pas de coordonner les onglets/).waitFor();
      assert.equal(await h.page.getByRole('button',{name:'Mettre à jour',exact:true}).count(),0);
      await h.page.getByRole('link',{name:'Installation manuelle et notes de version →'}).waitFor();
      assert.equal(h.applies,0);
      console.log('E2E update OK : navigateur sans Web Locks, repli manuel explicite.');
    }finally{await h.close();}
  }
  {
    const h=await harness();
    try{
      await openEditor(h.page);
      await h.page.getByRole('button',{name:'Compiler et tester'}).click();
      await h.runSeen;
      await confirm(h.page);
      await h.page.getByRole('alert').filter({hasText:'Mise à jour reportée'}).waitFor();
      assert.equal(h.applies,0);
      h.releaseRun();
      console.log('E2E update OK : compilation en cours bloque apply.');
    }finally{await h.close();}
  }
  {
    const h=await harness();
    try{
      const silent=await h.context.newPage();
      await silent.addInitScript(()=>{
        const post=BroadcastChannel.prototype.postMessage;
        BroadcastChannel.prototype.postMessage=function(message){
          if(message?.type!=='ack')return post.call(this,message);
        };
      });
      await silent.goto(base);
      await silent.getByRole('heading',{name:'Bonjour Nova.'}).waitFor();
      await confirm(h.page);
      await h.page.getByRole('alert').filter({hasText:'Un onglet ne répond pas'}).waitFor();
      assert.equal(h.applies,0);
      // A closed tab leaves a registry relic. Its absent browser lock, not elapsed time,
      // proves it can no longer edit; retry must recover without clearing all storage.
      await silent.close();
      await h.page.getByRole('button',{name:'Réessayer la mise à jour'}).click();
      await h.page.getByRole('button',{name:'Confirmer et redémarrer'}).click();
      await h.page.getByRole('region',{name:'Mise à jour de Ft_Next'}).waitFor({state:'hidden'});
      assert.equal(h.applies,1);assert.equal(h.prepares,1);
      console.log('E2E update OK : absence d’ACK bloque apply, fermeture prouvée par Web Locks permet de récupérer.');
    }finally{await h.close();}
  }
  {
    const h=await harness({phases:['failed']});
    try{
      await confirm(h.page);
      await h.page.getByRole('alert').filter({hasText:'TEST_FAILURE'}).waitFor();
      assert.equal(h.applies,0);
      console.log('E2E update OK : erreur du job affichée, aucun apply.');
    }finally{await h.close();}
  }
  {
    const h=await harness({supported:false});
    try{
      await h.page.getByText(/Installation depuis les sources/).waitFor();
      assert.equal(await h.page.getByRole('button',{name:'Mettre à jour',exact:true}).count(),0);
      assert.equal(await h.page.getByRole('link',{name:'Installation manuelle et notes de version →'}).getAttribute('href'),release);
      assert.equal(h.prepares,0);
      console.log('E2E update OK : installation non supportée, raison et lien manuel sans promesse automatique.');
    }finally{await h.close();}
  }
  {
    const h=await harness();
    try{
      h.options.offline=true;
      await confirm(h.page);
      await h.page.getByRole('alert').filter({hasText:'hors connexion'}).waitFor();
      assert.equal(h.applies,0);assert.equal(h.prepares,0);
      h.options.offline=false;
      await h.page.getByRole('button',{name:'Réessayer la mise à jour'}).click();
      await h.page.getByRole('button',{name:'Confirmer et redémarrer'}).click();
      await h.page.getByRole('region',{name:'Mise à jour de Ft_Next'}).waitFor({state:'hidden'});
      assert.equal(h.applies,1);
      console.log('E2E update OK : réseau indisponible sans fausse promesse, reconnexion et retry consentis.');
    }finally{await h.close();}
  }
  {
    const h=await harness({rollback:true});
    try{
      await confirm(h.page);
      await h.page.getByRole('alert').filter({hasText:'La mise à jour a été annulée'}).waitFor();
      assert.equal(await h.page.locator('[inert]').count(),0);
      assert.equal(h.applies,1);assert.equal(h.healthAfterApply,1);
      await h.page.getByRole('button',{name:'Recharger la page'}).waitFor();
      await h.page.getByRole('button',{name:'Réessayer la mise à jour'}).click();
      await h.page.getByRole('button',{name:'Confirmer et redémarrer'}).click();
      await h.page.getByRole('alert').filter({hasText:'La mise à jour a été annulée'}).waitFor();
      assert.equal(h.applies,2);assert.equal(h.prepares,2);assert.equal(h.controls,4);
      console.log('E2E update OK : rollback détecté sur ancienne version/nouvelle instance, déverrouillage et tokens renouvelés au retry.');
    }finally{await h.close();}
  }
  {
    const h=await harness({healthNeverSwitch:true});
    try{
      await h.page.clock.install();
      const healthSeen=h.page.waitForResponse(response=>response.url().endsWith('/api/health')&&h.applies>0);
      await confirm(h.page);
      await healthSeen;
      await h.page.clock.fastForward(100_000);
      await h.page.getByRole('alert').filter({hasText:'Redémarrage non confirmé'}).waitFor();
      assert.equal(h.applies,1);
      assert.equal(await h.page.locator('[inert]').count(),1);
      await h.page.getByRole('button',{name:'Recharger la page'}).waitFor();
      console.log('E2E update OK : attente health bornée, résultat inconnu garde les éditeurs verrouillés et propose de recharger.');
    }finally{await h.close();}
  }
  {
    const h=await harness({applyError:'UPDATE_BUSY'});
    try{
      await confirm(h.page);
      await h.page.getByRole('alert').filter({hasText:'déjà en cours'}).waitFor();
      assert.equal(await h.page.locator('[inert]').count(),0);
      assert.equal(h.applies,0);
      console.log('E2E update OK : refus explicite apply libère le verrou UI.');
    }finally{await h.close();}
  }
  {
    const h=await harness({prepareError:'OFFER_EXPIRED'});
    try{
      await confirm(h.page);
      await h.page.getByRole('alert').filter({hasText:'proposition a expiré'}).waitFor();
      assert.equal(h.applies,0);
      console.log('E2E update OK : proposition expirée, erreur explicite.');
    }finally{await h.close();}
  }
}finally{
  await browser.close();
  await new Promise<void>((resolve,reject)=>http.close(error=>error?reject(error):resolve()));
}
