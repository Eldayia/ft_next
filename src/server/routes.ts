import {Router} from 'express';
import {requireUser} from './auth.js';
import os from 'node:os';
import path from 'node:path';
import {readState,mutate,peekAttempt,finishedAttemptKeys} from './store.js';
import {exercises,exerciseById} from '../../content/exercises.js';
import {skills} from '../../content/skills.js';
import {startSession,nextSessionAttempt,finishSession,postMortem} from '../core/sessions.js';
import {examProfile,examProfiles} from '../../content/exam-profiles.js';
import {lessons,lessonForSkills} from '../../content/lessons.js';
import {refresh,color,unlocked,hardEligible,isDue,isWeak,progress,startAttempt,finishAttempt,event,choose,iso} from '../core/engine.js';
import {runCode,sourceHash} from './runner.js';
import {exportFile,importedState,replaceState} from './backup.js';
import type {LearnerState,Attempt,Mode} from '../core/types.js';
import {trackHandler} from './lifecycle.js';
import {root} from './paths.js';
import {resolveWorkspaceRoot,enableWorkspace,syncWorkspace,peekWorkspace,cleanupWorkspaces,confineDir,ctxPaths,persistMarker,hashText,userDirName,type WorkspaceCtx,type Marker} from './workspace.js';
import {realDeps,loadEditorConfig,detectEditors,buildLaunch,launch,isEditorId,createRateLimiter,CONFIG_EXAMPLE} from './editor-launch.js';
export const routes=Router();routes.use(requireUser);
const fail=(message:string,status=400)=>Object.assign(new Error(message),{status});
export function noSimulation(s:LearnerState){if(s.sessions.some(x=>x.kind==='simulation'&&!x.finishedAt))throw fail('Termine la simulation pour retrouver les aides et l’entraînement.');}
function attempt(s:LearnerState,id:string){const a=s.attempts.find(a=>a.id===id);if(!a)throw fail('Tentative introuvable.',404);return a;}
function active(s:LearnerState,id:string){const a=attempt(s,id);if(a.status!=='active')throw fail('Cette tentative est terminée.');return a;}
function cleanRun(r:any){return {...r,cases:r.cases.map((c:any)=>c.hidden?{name:'Test caché',hidden:true,passed:c.passed,exitCode:c.exitCode,error:c.error}:c)};}
export function publicAttempt(s:LearnerState,a:Attempt){const simulation=s.sessions.find(x=>x.id===a.sessionId&&x.kind==='simulation'&&!x.finishedAt);const sealed=simulation||(a.mode==='timed_hard'&&a.status==='active');return {...a,runs:sealed?a.runs.map(r=>({id:r.id,at:r.at,received:true})):a.runs.map(cleanRun),correct:sealed?null:a.correct};}
export function snapshot(s:LearnerState){const sim=s.sessions.find(x=>x.kind==='simulation'&&!x.finishedAt);const simIds=s.attempts.filter(a=>a.sessionId===sim?.id).map(a=>a.id);return {...s,recommendation:sim?null:s.recommendation,events:sim?s.events.filter(e=>!simIds.includes(e.data.attemptId as string)):s.events,examProfile,examProfiles,lessons:lessons.map(({sections,...l})=>({...l,sectionCount:sections.length,viewed:!!s.lessonsViewed[l.id]})),postMortems:s.sessions.filter(x=>x.finishedAt).map(x=>postMortem(s,x)),attempts:s.attempts.map(a=>publicAttempt(s,a)),progress:progress(s),skills:skills.map(x=>({...x,...s.mastery[x.id],color:color(s.mastery[x.id])})),catalog:exercises.map(({harness,solution,hints,testCases,...e})=>({...e,lessonId:lessonForSkills(e.skills)?.id,tests:testCases.filter(t=>!t.hidden),hiddenCount:testCases.filter(t=>t.hidden).length,unlocked:unlocked(s,exerciseById(e.id)),hardEligible:hardEligible(s,exerciseById(e.id)),due:isDue(s,exerciseById(e.id)),weak:isWeak(s,exerciseById(e.id)),color:color(s.mastery[e.skills[0]])})),serverNow:Date.now()};}
routes.get('/state',trackHandler(async(req,res)=>{res.json(snapshot(await readState(req.user!.id)));}));
routes.post('/select',trackHandler(async(req,res)=>{const s=await readState(req.user!.id);noSimulation(s);res.json({exerciseId:choose(s,req.body.kind).id});}));
routes.post('/attempts',trackHandler(async(req,res)=>{
 const modes:Mode[]=['free','timed_normal','timed_hard'];if(!modes.includes(req.body.mode))throw fail('Mode invalide.');
 const data=await mutate(req.user!.id,s=>{noSimulation(s);if(s.sessions.some(x=>!x.finishedAt))throw fail('Termine d’abord la session en cours.');const existing=s.attempts.find(a=>a.status==='active');if(existing)return {attempt:publicAttempt(s,existing),resumed:true};const a=startAttempt(s,exerciseById(req.body.exerciseId),req.body.mode);return {attempt:publicAttempt(s,a)};});if(!(data as any).resumed)await runWorkspaceCleanup(req.user).catch(()=>{});res.json(data);
}));
routes.post('/attempts/:id/draft',trackHandler(async(req,res)=>{
 if(typeof req.body.code!=='string'||req.body.code.length>60000)throw fail('Le code doit contenir au maximum 60 000 caractères.');
 const saved=await mutate(req.user!.id,s=>{const a=attempt(s,req.params.id as string);if(a.status!=='active')return false;if(a.workspace?.mode==='ide')throw fail('IDE_MODE',409);if(a.running)throw fail('Compilation en cours.');a.code=req.body.code;return true;});res.json({saved,finished:!saved});
}));
routes.post('/attempts/:id/help',trackHandler(async(req,res)=>{
 res.json(await mutate(req.user!.id,s=>{noSimulation(s);const a=active(s,req.params.id as string);if(a.mode==='timed_hard')throw fail('Aucune aide pendant le mode Hard.');const e=exerciseById(a.exerciseId);if(req.body.solution===true){a.helpLevel=5;a.firstHelpAt??=iso();event(s,'solution_requested',{attemptId:a.id});return {level:5,text:e.solution};}a.helpLevel=Math.min(4,a.helpLevel+1);a.firstHelpAt??=iso();event(s,'hint_requested',{attemptId:a.id,level:a.helpLevel});return {level:a.helpLevel,text:e.hints[a.helpLevel-1]};}));
}));
routes.post('/attempts/:id/run',trackHandler(async(req,res)=>{
 // En mode IDE le fichier sur disque fait foi : body.code est ignoré.
 let pending:PendingMarker;
 const a=await mutate(req.user!.id,async s=>{const a=active(s,req.params.id as string);if(a.running)throw fail('Une compilation est déjà en cours.');if(a.mode==='timed_hard'&&Date.now()>Date.parse(a.startedAt)+a.timeTargetSeconds!*1000)throw fail('Le délai Hard est terminé. Termine la tentative pour voir le bilan.');
  if(a.workspace?.mode==='ide'){const c=workspaceCtx(req,a),r=await syncWorkspace(c,a.code);a.code=r.code;if(r.marker)pending={c,marker:r.marker};}
  else{if(typeof req.body.code!=='string'||req.body.code.length>60000)throw fail('Code invalide.');a.code=req.body.code;}
  a.running=true;return a;});
 await flushMarker(pending);
 try{const result=await runCode(exerciseById(a.exerciseId),a.code);result.sourceHash=sourceHash(a.code);const data=await mutate(req.user!.id,s=>{const current=attempt(s,a.id);current.running=false;current.runs.push(result);event(s,'code_run',{attemptId:a.id,runId:result.id,mode:a.mode,...(a.mode==='simulation'?{}:{correct:result.correct,category:result.category})});return publicAttempt(s,current);});res.json({attempt:data});
 // Un échec du runner (erreur avec status, ex. 503) remonte au client ; la tentative
 // n’a reçu ni Run ni preuve, et running est réinitialisé (aussi fait au démarrage).
 }catch(e){await mutate(req.user!.id,s=>{attempt(s,a.id).running=false;}).catch(()=>{});throw e;}
}));
routes.post('/attempts/:id/finish',trackHandler(async(req,res)=>{
 let pending:PendingMarker;
 const out=await mutate(req.user!.id,async s=>{const a=attempt(s,req.params.id as string);if(a.status==='finished')return {attempt:publicAttempt(s,a)};if(a.running)throw fail('Compilation en cours.');
  if(a.workspace?.mode==='ide'){try{const c=workspaceCtx(req,a),r=await syncWorkspace(c,a.code);a.code=r.code;if(r.marker)pending={c,marker:r.marker};}catch(e){if(!req.body.abandon)throw e;}}
  if(!req.body.abandon&&a.runs.length&&a.runs.at(-1)?.sourceHash!==sourceHash(a.code))throw fail('Le code a changé : compile-le avant de terminer.');if(!a.runs.length&&!req.body.abandon)throw fail('Compile ton code avant de terminer, ou abandonne la tentative.');a.abandoned=!!req.body.abandon;finishAttempt(s,a,Date.now(),a.mode==='simulation');return {attempt:publicAttempt(s,a)};});
 await flushMarker(pending);
 res.json(out);
}));

// --- Atelier sur disque (mode IDE externe) -------------------------------------
// Le client ne fournit jamais de chemin : tout est dérivé côté serveur.
const editorConfigPath=()=>process.env.FT_NEXT_EDITOR_CONFIG?path.resolve(process.env.FT_NEXT_EDITOR_CONFIG):path.join(root,'.local/editor.json');
const workspaceRoot=()=>resolveWorkspaceRoot({env:process.env,installRoot:root,home:os.homedir()});
export function workspaceCtx(req:{user?:{id:string;username:string}},a:Attempt):WorkspaceCtx{
 return {root:workspaceRoot(),userId:req.user!.id,username:req.user!.username,attemptId:a.id,mode:a.mode,exercise:exerciseById(a.exerciseId)};
}
// Sans `user` (démarrage) tous les profils sont nettoyés ; avec `user`, seulement le sien.
export async function runWorkspaceCleanup(user?:{id:string;username:string}){
 const finished=await finishedAttemptKeys();
 return cleanupWorkspaces({root:workspaceRoot(),isFinished:(userId,attemptId)=>finished.has(`${userId}/${attemptId}`),...(user?{onlyUserDir:userDirName(user.username,user.id)}:{})});
}
type PendingMarker={c:WorkspaceCtx;marker:Marker}|undefined;
// Le marqueur est écrit APRÈS le COMMIT de la transaction.
const flushMarker=(pending:PendingMarker)=>pending?persistMarker(pending.c,pending.marker).catch(()=>{}):Promise.resolve();
async function workspaceView(c:WorkspaceCtx,a:Attempt){
 const p=await peekWorkspace(c,a.code);
 return {mode:a.workspace?.mode??'app',since:a.workspace?.since??null,dir:p.dir,file:p.filePath,fileName:c.exercise.expectedFiles[0],exists:p.exists,size:p.size??null,mtimeMs:p.mtimeMs??null,differs:p.differs??false,error:p.error??null};
}
function perUser(options?:Parameters<typeof createRateLimiter>[1]){
 const map=new Map<string,ReturnType<typeof createRateLimiter>>();
 return (userId:string)=>{let l=map.get(userId);if(!l){l=createRateLimiter(Date.now,options);map.set(userId,l);}return l;};
}
const openLimiter=perUser(),cleanupLimiter=perUser({minGapMs:1000,max:30,windowMs:10*60_000}),syncLimiter=perUser({minGapMs:0,max:300,windowMs:60_000});
const throttle=(l:ReturnType<typeof createRateLimiter>,what:string)=>{const t=l.take();if(!t.ok)throw fail(`Trop de requêtes (${what}) : réessaie dans ${Math.ceil(t.retryAfterMs/1000)} s.`,429);};
const shown=(p:string)=>{
 for(const [base,prefix] of [[root,''],[os.homedir(),'~/']] as const){
  const r=path.relative(base,p);
  if(r&&!r.startsWith('..')&&!path.isAbsolute(r))return prefix+r.split(path.sep).join('/');
 }
 return p;
};
routes.get('/editors',trackHandler(async(req,res)=>{
 const deps=realDeps(),load=loadEditorConfig(editorConfigPath(),deps);
 let rootDir:string|null=null,rootError:string|null=null;
 try{rootDir=shown(workspaceRoot());}catch(e:any){rootError=e.message;}
 res.json({editors:detectEditors(deps,load),config:{path:shown(load.path),error:load.error,configured:!!load.config?.custom,example:CONFIG_EXAMPLE},workspaceRoot:rootDir,workspaceError:rootError});
}));
routes.get('/attempts/:id/workspace',trackHandler(async(req,res)=>{
 const a=await peekAttempt(req.user!.id,req.params.id as string);if(!a)throw fail('Tentative introuvable.',404);
 res.json(await workspaceView(workspaceCtx(req,a),a));
}));
routes.post('/attempts/:id/workspace',trackHandler(async(req,res)=>{
 const {mode,resolve,code}=req.body;
 if(mode!=='ide'&&mode!=='app')throw fail('Mode d’atelier invalide.');
 if(resolve!==undefined&&resolve!=='keep-file'&&resolve!=='keep-app')throw fail('Résolution de conflit invalide.');
 if(code!==undefined&&(typeof code!=='string'||code.length>60000))throw fail('Le code doit contenir au maximum 60 000 caractères.');
 let pending:PendingMarker;
 const out=await mutate(req.user!.id,async s=>{
  const a=active(s,req.params.id as string);if(a.running)throw fail('Compilation en cours.');
  const c=workspaceCtx(req,a);
  let extra:{backup:string|null;warnings:string[]}={backup:null,warnings:[]};
  if(mode==='ide'&&a.workspace?.mode!=='ide'){
   if(typeof code==='string')a.code=code;
   const r=await enableWorkspace(c,a.code,resolve);
   if(!r.ok)return {conflict:r.conflict};
   a.code=r.code;a.workspace={mode:'ide',since:iso()};pending={c,marker:r.marker};extra={backup:r.backup,warnings:r.warnings};
   event(s,'workspace_ide_enabled',{attemptId:a.id,mode:a.mode});
  }else if(mode==='app'&&a.workspace?.mode==='ide'){
   // Import final depuis le disque ; `force` laisse quitter le mode IDE si le fichier est illisible.
   try{const r=await syncWorkspace(c,a.code);a.code=r.code;if(r.marker)pending={c,marker:r.marker};}catch(e){if(req.body.force!==true)throw e;}
   a.workspace={mode:'app',since:iso()};
  }
  return {attempt:publicAttempt(s,a),workspace:await workspaceView(c,a),...extra};
 });
 if('conflict' in out){res.status(409).json({error:'Le fichier sur le disque diffère de la version de l’application.',code:'WORKSPACE_CONFLICT',conflict:out.conflict});return;}
 await flushMarker(pending);
 if(mode==='ide')await runWorkspaceCleanup(req.user).catch(()=>{});
 res.json(out);
}));
// Contrat : renvoie toujours {mode, code, hash, changed}. La comparaison se fait d'abord
// en lecture seule ; mutate (verrou) n'est pris que si le disque diffère.
routes.post('/attempts/:id/workspace/sync',trackHandler(async(req,res)=>{
 throttle(syncLimiter(req.user!.id),'synchronisation');
 const a=await peekAttempt(req.user!.id,req.params.id as string);if(!a)throw fail('Tentative introuvable.',404);
 const unchanged=(code:string,hash:string,extra:object={})=>({mode:a.workspace?.mode??'app',code,hash,changed:false,...extra});
 if(a.workspace?.mode!=='ide'||a.status!=='active'){res.json(unchanged(a.code,hashText(a.code)));return;}
 if(a.running){res.json(unchanged(a.code,hashText(a.code),{busy:true}));return;}
 const first=await syncWorkspace(workspaceCtx(req,a),a.code);
 if(!first.changed){
  await flushMarker(first.marker&&{c:workspaceCtx(req,a),marker:first.marker});
  res.json(unchanged(a.code,first.hash,{missing:first.missing}));return;
 }
 let pending:PendingMarker;
 const out=await mutate(req.user!.id,async s=>{
  const cur=attempt(s,req.params.id as string);
  if(cur.workspace?.mode!=='ide'||cur.status!=='active'||cur.running)return {mode:cur.workspace?.mode??'app',code:cur.code,hash:hashText(cur.code),changed:false};
  const c=workspaceCtx(req,cur),r=await syncWorkspace(c,cur.code);
  if(r.changed)cur.code=r.code;
  if(r.marker)pending={c,marker:r.marker};
  return {mode:'ide',code:cur.code,hash:r.hash,changed:r.changed,missing:r.missing};
 });
 await flushMarker(pending);
 res.json(out);
}));
routes.post('/attempts/:id/workspace/open',trackHandler(async(req,res)=>{
 const editor=req.body.editor;
 if(!isEditorId(editor))throw fail('Éditeur inconnu.');
 const a=await peekAttempt(req.user!.id,req.params.id as string);if(!a)throw fail('Tentative introuvable.',404);
 if(a.status!=='active')throw fail('Cette tentative est terminée.');
 if(a.workspace?.mode!=='ide')throw fail('Active d’abord le mode IDE.',409);
 const p=ctxPaths(workspaceCtx(req,a)),dir=await confineDir(p,false);
 if(!dir)throw fail('Dossier introuvable : réactive le mode IDE.',409);
 const deps=realDeps();
 const spec=buildLaunch(editor,{dir,file:path.join(dir,p.file)},deps,loadEditorConfig(editorConfigPath(),deps));
 throttle(openLimiter(req.user!.id),'lancement d’éditeur');
 await launch(spec,deps);
 res.json({opened:true,editor});
}));
routes.post('/workspaces/cleanup',trackHandler(async(req,res)=>{
 throttle(cleanupLimiter(req.user!.id),'nettoyage');
 res.json(await runWorkspaceCleanup(req.user));
}));

routes.post('/sessions',trackHandler(async(req,res)=>{
 if(!['sprint','simulation'].includes(req.body.kind))throw fail('Type de session invalide.');
 res.json(await mutate(req.user!.id,s=>({session:startSession(s,req.body.kind,Date.now(),Math.random,req.body.profileId===undefined?undefined:String(req.body.profileId))})));
}));
routes.post('/sessions/:id/next',trackHandler(async(req,res)=>{
 res.json(await mutate(req.user!.id,s=>{const session=s.sessions.find(x=>x.id===req.params.id);if(!session)throw fail('Session introuvable.',404);const a=nextSessionAttempt(s,session);return {attempt:a?publicAttempt(s,a):null};}));
}));
routes.post('/sessions/:id/finish',trackHandler(async(req,res)=>{
 res.json(await mutate(req.user!.id,s=>{const session=s.sessions.find(x=>x.id===req.params.id);if(!session)throw fail('Session introuvable.',404);finishSession(s,session);return postMortem(s,session);}));
}));

function noAssistance(s:LearnerState){noSimulation(s);if(s.attempts.some(a=>a.mode==='timed_hard'&&a.status==='active'))throw fail('Les leçons sont disponibles après la tentative Hard.');}
routes.get('/lessons/:id',trackHandler(async(req,res)=>{const s=await readState(req.user!.id);noAssistance(s);const lesson=lessons.find(l=>l.id===req.params.id);if(!lesson)throw fail('Leçon introuvable.',404);res.json(lesson);}));
routes.post('/lessons/:id/viewed',trackHandler(async(req,res)=>{await mutate(req.user!.id,s=>{noAssistance(s);if(!lessons.some(l=>l.id===req.params.id))throw fail('Leçon introuvable.',404);s.lessonsViewed[req.params.id as string]=iso();event(s,'lesson_viewed',{lessonId:req.params.id});});res.json({viewed:true});}));

routes.get('/export',trackHandler(async(req,res)=>{
 const state=await readState(req.user!.id);const day=new Date().toISOString().slice(0,10);
  const name=`Ft_Next-${req.user!.username}-${day}.json`;
  res.setHeader('Content-Disposition',`attachment; filename="Ft_Next-progression-${day}.json"; filename*=UTF-8''${encodeURIComponent(name)}`);
 res.json(exportFile(req.user!.username,state));
}));
routes.post('/import',trackHandler(async(req,res)=>{
 const imported=importedState(req.body);
 await mutate(req.user!.id,s=>{replaceState(s,imported);});
 res.json({imported:true,attempts:imported.attempts.length});
}));
routes.post('/profile',trackHandler(async(req,res)=>{
 const date=req.body.targetDate;
 if(date!==null&&(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||Number.isNaN(Date.parse(date))))throw fail('Date d’examen invalide.');
 await mutate(req.user!.id,s=>{s.profile.targetDate=date;event(s,'profile_updated',{targetDate:date});refresh(s);});res.json({targetDate:date});
}));
