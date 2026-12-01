import express from 'express';
import path from 'node:path';
import {migrate,closeDatabase,learnerStateRows,learnerStateUserIds} from './db-local.js';
import {root} from './paths.js';
import {sqliteStartStatus} from '../../scripts/migrate-postgres.mjs';
import {auth,identify} from './auth.js';
import {routes,runWorkspaceCleanup} from './routes.js';
import {createUpdateRouter,createUpdateChecker,currentVersion} from './updates.js';
import {createLifecycle,instanceId,managedLaunch} from './lifecycle.js';
import {createUpdateService,validJobId} from './update-service.js';
import {runnerBusy} from './runner.js';
import {mutate} from './store.js';
import {resolvePodmanTarget,usesPodmanMachine} from '../../scripts/podman-target.mjs';
const startJobId=process.env.FT_NEXT_UPDATE_JOB_ID;
if(startJobId!==undefined&&(!validJobId(startJobId)||!managedLaunch()))throw new Error('INVALID_UPDATE_RESTART');
if(usesPodmanMachine()&&!managedLaunch()){
  const target=resolvePodmanTarget();
  if(!target.connection)throw new Error('PODMAN_VALIDATED_CONNECTION_REQUIRED');
  process.env.FT_NEXT_PODMAN_CONNECTION=target.connection;
}
// Une progression PostgreSQL héritée n'est jamais recouverte par une base vide :
// la migration (scripts/migrate-postgres.mjs, lancée par runtime-services) doit avoir
// réussi ; FT_NEXT_SKIP_PG_MIGRATION=1 est le seul contournement, assumé.
const dbStatus=sqliteStartStatus({installRoot:root});
if(dbStatus==='legacy')throw new Error('LEGACY_DATABASE_MIGRATION_REQUIRED : une progression PostgreSQL héritée (.local/db.json) n’a pas été migrée. Lance « node scripts/migrate-postgres.mjs » (Podman doit pouvoir démarrer ft-next-db) ou définis FT_NEXT_SKIP_PG_MIGRATION=1 pour démarrer avec une base SQLite vide.');
if(dbStatus==='bypassed')console.error('FT_NEXT_SKIP_PG_MIGRATION=1 : la progression PostgreSQL héritée est ignorée, Ft_Next démarre avec une base SQLite vide.');
await migrate();
// A checked update already drained every accepted runner/handler. Do not run
// mutate()/clock reconciliation before the updater commits the new instance.
if(!startJobId)for(const row of learnerStateUserIds()){await mutate(row,s=>{for(const a of s.attempts)a.running=false;});}
// Nettoyage prudent des dossiers d'atelier (lecture seule en base, hors requête).
if(!startJobId)try{
  const report=await runWorkspaceCleanup();
  if(report.removed.length)console.log(`Rendus terminés nettoyés : ${report.removed.length} élément(s) supprimé(s).`);
}catch(e:any){console.error('Nettoyage des dossiers de rendu ignoré :',e?.message);}
const port=Number(process.env.FT_NEXT_PORT||process.env.NEXT_PORT||4318);
if(!Number.isInteger(port)||port<1||port>65535)throw new Error('Port invalide (FT_NEXT_PORT / NEXT_PORT).');
const app=express();
app.disable('x-powered-by');
const send=(message:object)=>new Promise<void>((resolve,reject)=>{
  if(!managedLaunch())return reject(new Error('UNSUPPORTED_INSTALLATION'));
  process.send!(message,error=>error?reject(error):resolve());
});
const lifecycle=createLifecycle({
  startJobId,
  runnerBusy,
  timedActivity:async()=>{
   for(const row of learnerStateRows()){
    const s=row.data as {attempts?:unknown[];sessions?:unknown[]}|null;
    if(!s||!Array.isArray(s.attempts)||!Array.isArray(s.sessions))return true;
    if(s.sessions.some((x:any)=>!x.finishedAt)||s.attempts.some((a:any)=>a.running||(a.status==='active'&&a.mode!=='free')))return true;
   }
   return false;
},
  send,closePool:()=>closeDatabase(),exit:()=>process.exit(0),
});
app.use(lifecycle.middleware);
app.use((req,res,next)=>{
  if(![`127.0.0.1:${port}`,`localhost:${port}`].includes(req.headers.host??''))return res.status(403).send('Hôte refusé');
  const origin=req.headers.origin;if(origin&&![`http://127.0.0.1:${port}`,`http://localhost:${port}`].includes(origin))return res.status(403).send('Origine refusée');
  res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'");
  if(req.path.startsWith('/api'))res.setHeader('Cache-Control','no-store');
  if(req.method==='POST'&&!req.is('application/json'))return res.status(415).json({error:'JSON requis.'});next();
});
app.get('/api/health',(_req,res)=>res.json({app:'Ft_Next',status:'ok',version:1,appVersion:currentVersion(),instanceId,canQuit:managedLaunch()}));
// The update router owns its raw parser so duplicate JSON keys cannot be
// erased by the application's ordinary JSON parser.
const updateService=createUpdateService({root,version:currentVersion(),notification:createUpdateChecker(),apply:jobId=>lifecycle.apply(jobId)});
app.use('/api/updates',createUpdateRouter({port,service:updateService}));
const json=express.json({limit:'128kb'}),importJson=express.json({limit:'20mb'});
app.use((req,res,next)=>(req.path==='/api/import'?importJson:json)(req,res,next));
// Before identify: `supervisor.mjs --stop` has no session cookie. Host/Origin/JSON checks above still apply.
app.post('/api/app/quit',(_req,res)=>{
  if(!managedLaunch())return res.status(404).json({error:'QUIT_UNAVAILABLE'});
  // An update gate/drain/check is already answered 503 by the lifecycle middleware before this route.
  if(runnerBusy())return res.status(409).json({error:'QUIT_BUSY'});
  res.status(202).json({ok:true});
  res.once('finish',()=>{void send({type:'quit-request'}).catch(()=>{});});
});
app.use('/api',identify);
app.use('/api/auth',auth);
app.use('/api',routes);
app.use(express.static(path.join(root,'dist')));
app.get('/{*path}',(_req,res)=>res.sendFile(path.join(root,'dist/index.html')));
app.use((err:any,_req:express.Request,res:express.Response,_next:express.NextFunction)=>{console.error(err.message);res.status(err.status??400).json({error:err.message||'Une erreur est survenue. Ton travail enregistré est conservé.'});});
const server=app.listen(port,'127.0.0.1',()=>{
  console.log(`Ft_Next prêt sur http://127.0.0.1:${port}`);
  if(managedLaunch())void send({type:'ready',instanceId,appVersion:currentVersion()}).catch(()=>{});
});
if(managedLaunch())process.on('message',(message:unknown)=>{
  if(!message||typeof message!=='object')return;
  const m=message as Record<string,unknown>;
  if(m.type==='update-drain'&&validJobId(m.jobId))void lifecycle.drain(m.jobId,server);
  if(m.type==='update-abort'&&validJobId(m.jobId)){lifecycle.abort(m.jobId);updateService.abortApply?.(m.jobId);}
  if(m.type==='update-commit'&&validJobId(m.jobId)&&m.jobId===startJobId)lifecycle.commit(m.jobId);
  if(m.type==='shutdown'&&m.reason==='exit'){
   server.close(()=>{void closeDatabase().then(()=>process.exit(0));});
  }
  // A shutdown/update without a successful matching drain must never interrupt
  // work or acknowledge a safe switch.
});
