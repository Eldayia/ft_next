import React,{useState,useEffect,useLayoutEffect,useRef,useCallback} from 'react';
import {api,workspaceDisable,workspaceEnable,workspaceConflict,workspaceOpen,workspaceSync,type EditorId,type HealthInfo,type WorkspaceConflict,type WorkspaceResolve} from './api';
import {ExternalIdeSettings,IdePanel} from './ide';
import {registerUpdateParticipant,trackUpdateAction,updateLocked} from './update-coordination';
import {SessionIntro,SessionView} from './session';
import {Lessons} from './lessons';
import {ExamPrepMap} from './exam-prep';
import {CodeEditor,type CodeEditorHandle} from './code-editor';
import {editorFeatures} from './code-editor/policy';
import {EDITOR_FONTS,FONT_SIZE_MAX,FONT_SIZE_MIN,KEYMAPS,useEditorPrefs,type EditorFont,type Keymap} from './editor-prefs';
import {TrainingCatalog} from './training-catalog';
import {placementLine} from './catalog-filters';
import {Icon,Sidebar,Topbar,ShortcutsHelp,ThemePicker,QuitControl,useShortcuts,useStopped} from './shell';
import {SECTIONS,SECTION_LABELS,contextOf,crumbs,normalizeRoute,parseHash,sameRoute,titleFor,toHash,type Route,type Section,type CrumbLookup} from './navigation';
import {examPrepAxes} from '../../content/exam-prep-map';
import type {Mode} from '../core/types';
const modeNames:Record<Mode,string>={free:'Libre',timed_normal:'Normal',timed_hard:'Hard',simulation:'Simulation'};
// Facteur principal décidé par engine.recommend : une étiquette courte et lisible.
const factorLabels:Record<string,string>={repeated_mistake:'Erreur répétée',review_due:'Révision due',fragile:'Notion fragile',exam_soon:'Examen proche',calibration:'À calibrer'};
export const duration=(s:number)=>`${Math.floor(Math.max(0,s)/60).toString().padStart(2,'0')}:${Math.floor(Math.max(0,s)%60).toString().padStart(2,'0')}`;
export const pct=(n:number)=>Math.round(n*100)+' %';
const sectionIntro:Record<Section,string>={
 entrainement:'Choisis un exercice et vérifie ta compréhension en écrivant du C.',
 'preparation-c':'Parcours les exercices par compétences transversales, sans ordre imposé.',
 lecons:'Une notion à la fois, expliquée ligne par ligne, à pratiquer juste après.',
 revisions:'Retrouve une notion au moment où elle risque de s’effacer.',
 faiblesses:'Un point fragile, une occasion de le rendre plus solide.',
 sprint:'Une séquence choisie pour toi : enchaîne les exercices sans les sélectionner.',
};
const sessionRoute=(s:any):Route=>s.kind==='simulation'?{page:'sim',sessionId:s.id}:{page:'learn',section:'sprint',sessionId:s.id};
export function isSupportedBackupApp(app:unknown){return app==='Ft_Next'||app==='next';}
function Dot({color}:{color:string}){return <span className={'status-dot '+color}/>;}
// Gris = ni fragile ni stable : jamais tenté, ou déjà croisé sans preuve suffisante.
function Badge({color}:{color:string}){return <span className="badge"><Dot color={color}/>{color==='red'?'À consolider':color==='green'?'Stable':'À calibrer'}</span>;}
export function Workspace({user,onLogout}:{user:{username:string};onLogout:()=>void}){
 const [data,setData]=useState<any>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[notice,setNotice]=useState('');
 const [route,setRoute]=useState<Route>(()=>parseHash(window.location.hash));
 const [helpOpen,setHelpOpen]=useState(false),[canQuit,setCanQuit]=useState(false);
 const stopped=useStopped();
 const routeRef=useRef(route);routeRef.current=route;
 const updateState=useRef({data,busy});
 updateState.current={data,busy};
 useLayoutEffect(()=>registerUpdateParticipant({
  blocked:()=>{const {data,busy}=updateState.current;return !data||busy||data.attempts.some((a:any)=>a.status==='active'&&(a.mode==='timed_hard'||a.mode==='simulation'))||data.sessions.some((s:any)=>!s.finishedAt);},
  flush:async()=>{},
 }),[]);
 const nickname=user.username;
 // Une seule source de vérité : le hash. go() n'empile jamais deux fois la même adresse.
 const trail=useRef<string[]>([]);
 const entry=()=>(window.history.state as {ftIndex?:number}|null)?.ftIndex??0;
 const writeHash=(hash:string,replace:boolean)=>{
  const index=replace?entry():entry()+1;
  if(replace)window.history.replaceState({ftIndex:index},'',hash);else window.history.pushState({ftIndex:index},'',hash);
  trail.current.length=index+1;trail.current[index]=hash;
 };
 const go=useCallback((next:Route,options:{replace?:boolean}={})=>{
  const target=normalizeRoute(next),hash=toHash(target);
  if(hash!==window.location.hash)writeHash(hash,!!options.replace);
  if(sameRoute(routeRef.current,target))return;
  routeRef.current=target;setRoute(target);setError('');setNotice('');
 },[]);
 // Quitter une fiche, un atelier ou une leçon : si l'entrée précédente est déjà la destination, on recule
 // dans l'historique pour que le bouton Retour du navigateur ne rouvre pas ce qu'on vient de fermer.
 const leave=useCallback((target:Route)=>{
  const index=entry();
  if(index>0&&trail.current[index-1]===toHash(target))window.history.back();
  else go(target);
 },[go]);
 useEffect(()=>{
  const canonical=toHash(routeRef.current);
  window.history.replaceState({ftIndex:entry()},'',canonical);
  trail.current[entry()]=canonical;
  const onHashChange=()=>{
   const target=parseHash(window.location.hash),hash=toHash(target);
   if(window.location.hash!==hash)window.history.replaceState({ftIndex:entry()},'',hash);
   trail.current[entry()]=hash;
   routeRef.current=target;setRoute(target);setError('');setNotice('');
  };
  window.addEventListener('hashchange',onHashChange);
  return()=>window.removeEventListener('hashchange',onHashChange);
 },[]);
 useEffect(()=>{api('/health').then((h:HealthInfo)=>setCanQuit(h?.canQuit===true)).catch(()=>{});},[]);
 const contextRoute=()=>contextOf(routeRef.current);
 const openLesson=(id:string)=>go({page:'learn',section:'lecons',lessonId:id});
 const load=async()=>{const d=await api('/state');setData(d);return d;};
 useEffect(()=>{load().catch(e=>setError(e.message));},[]);
 async function action(fn:()=>Promise<void>){if(busy||updateLocked())return;updateState.current.busy=true;setBusy(true);setError('');try{await fn();await load();}catch(e:any){setError(e.message);}finally{updateState.current.busy=false;setBusy(false);}}
 const start=(e:any,mode:Mode)=>action(async()=>{const d=await api('/attempts',{exerciseId:e.id,mode});await load();go({...contextRoute(),attemptId:d.attempt.id},{replace:!!routeRef.current.exerciseId});if(d.resumed)setNotice('Ta tentative en cours a été reprise.');});
 const open=(id:string)=>go({...contextRoute(),exerciseId:id});
 const openSession=async(id:string)=>{const d=await load();const s=d.sessions.find((x:any)=>x.id===id);if(s)go(sessionRoute(s));};
 const reviewSession=(id:string)=>{const s=data?.sessions.find((x:any)=>x.id===id);if(s)go(sessionRoute(s));};
 const unfinishedSession=data?.sessions.find((s:any)=>!s.finishedAt);
 const session=data&&(unfinishedSession??data.sessions.find((s:any)=>s.id===route.sessionId));
 const locked=!!session&&!session.finishedAt;
 // Session non terminée : elle reste l'écran courant ; une adresse inconnue retombe sur son contexte.
 useEffect(()=>{
  if(!data)return;
  const unfinished=data.sessions.find((s:any)=>!s.finishedAt);
  if(unfinished&&route.sessionId!==unfinished.id)go(sessionRoute(unfinished),{replace:true});
  else if(route.sessionId&&!data.sessions.some((s:any)=>s.id===route.sessionId))go(contextOf(route),{replace:true});
  else if(route.attemptId&&!data.attempts.some((a:any)=>a.id===route.attemptId))go(contextOf(route),{replace:true});
  else if(route.exerciseId&&!data.catalog.some((e:any)=>e.id===route.exerciseId))go(contextOf(route),{replace:true});
 },[data,route]);
 const lookup:CrumbLookup={
  exercise:id=>data?.catalog.find((e:any)=>e.id===id)?.title,
  lesson:id=>data?.lessons.find((l:any)=>l.id===id)?.title,
  axis:id=>id==='other'?'Autres exercices':examPrepAxes.find(axis=>axis.id===id)?.title,
  attemptExercise:id=>{const a=data?.attempts.find((x:any)=>x.id===id);const e=a&&data.catalog.find((x:any)=>x.id===a.exerciseId);return e?{id:e.id,title:e.title}:undefined;},
 };
 useEffect(()=>{document.title=titleFor(route,lookup);});
 // Changement de route : le titre de page reçoit le focus pour orienter clavier et lecteur d'écran.
 // Pas au premier rendu, et jamais pendant un atelier ou une session : l'éditeur garde ses frappes.
 const oriented=useRef(false);
 useEffect(()=>{
   if(!oriented.current){oriented.current=true;return;}
   if(route.attemptId||route.sessionId)return;
   document.querySelector<HTMLElement>('#contenu h1')?.focus();
 },[route]);
 useShortcuts({disabled:locked,go,openHelp:()=>setHelpOpen(true),
  back:!locked&&route.exerciseId?()=>leave(contextOf(route)):!locked&&route.lessonId&&!route.attemptId?()=>leave({page:'learn',section:'lecons'}):undefined});
 if(!data)return <main className="auth"><p>{error||'Lecture de ton parcours…'}</p></main>;
 if(stopped)return <main className="auth"><div className="stopped"><div className="brand"><img src="/ft_next.svg" alt=""/>Ft_Next</div><h1>Ft_Next est arrêté.</h1><p>Tu peux fermer cet onglet.</p></div></main>;
 const rec=data.recommendation,recExercise=data.catalog.find((e:any)=>e.id===rec?.exerciseId),active=data.attempts.find((a:any)=>a.status==='active'),attempt=data.attempts.find((a:any)=>a.id===route.attemptId),exercise=data.catalog.find((e:any)=>e.id===route.exerciseId);
 const section=route.section,page=route.page;
 const logout=()=>{window.history.replaceState({ftIndex:entry()},'',window.location.pathname+window.location.search);onLogout();};
 const working=!!active||locked;
 const challenge=(kind:'classic'|'random')=>action(async()=>{const d=await api('/select',{kind});open(d.exerciseId);});
 const recommendation=rec&&<><div className="recommendation"><div className="row between"><span className="eyebrow">À FAIRE MAINTENANT</span><span className="pill">{modeNames[rec.mode as Mode]}</span></div><div className="recommend-title"><span className="code-symbol large"><Icon name="code"/></span><div><h2>{recExercise.title}</h2><p>{recExercise.category} · environ {recExercise.estimatedMinutes} minutes</p></div></div><div className="reason"><span>Pourquoi maintenant ? <span className="pill">{factorLabels[rec.mainFactor]??'À calibrer'}</span></span><p>{rec.reasonText}</p>{rec.lessonId&&<button className="text-button" onClick={()=>openLesson(rec.lessonId)}>Rappel court avant de commencer →</button>}</div><button className="primary" disabled={busy} onClick={()=>start(recExercise,rec.mode)}>Commencer <Icon name="arrow"/></button><button className="text-button" onClick={()=>open(recExercise.id)}>Voir l’exercice</button></div><p className="calibration-note"><Dot color="gray"/> Une notion déjà vue reste à confirmer par la pratique.</p></>;
  // Lien d'évitement : premier élément focusable ; il donne le focus au contenu sans toucher au hash.
  return <div className="shell"><a className="skip-link" href="#contenu" onClick={event=>{event.preventDefault();document.getElementById('contenu')?.focus();}}>Aller au contenu</a><Sidebar route={route} go={go} locked={locked} dueCount={data.catalog.filter((e:any)=>e.due).length} username={nickname} canQuit={canQuit} working={working}/><div className="shell-body"><Topbar items={crumbs(route,lookup)} interactive={!locked} onHelp={()=>setHelpOpen(true)}/><main id="contenu" tabIndex={-1}>{error&&<div role="alert" className="error">{error}<button className="text-button" onClick={()=>setError('')}>Fermer</button></div>}{notice&&<p className="notice" role="status">{notice}</p>}
 {active&&!attempt&&!session&&<div className="resume"><div><strong>Une tentative est en cours</strong><p>{data.catalog.find((e:any)=>e.id===active.exerciseId)?.title} · {modeNames[active.mode as Mode]}</p></div><button onClick={()=>go({...contextOf(route),attemptId:active.id})}>Reprendre →</button></div>}
 {session?<SessionView key={session.id} session={session} data={data} busy={busy} action={action} refresh={load} Editor={Editor} onBack={()=>go(session.kind==='simulation'?{page:'sim'}:{page:'learn',section:'sprint'})} onRecommendation={()=>go({page:'now'})} onLesson={openLesson}/>:attempt?<Editor key={attempt.id} attempt={attempt} exercise={data.catalog.find((e:any)=>e.id===attempt.exerciseId)} serverNow={data.serverNow} busy={busy} refresh={load} action={action} onBack={()=>leave(contextRoute())} onLesson={openLesson} onNext={()=>go({page:'now'})}/>:exercise?<><button className="text-button back" onClick={()=>leave(contextOf(route))}>← Retour</button><p className="eyebrow">{exercise.category.toUpperCase()} / NIVEAU {exercise.difficulty}</p><h1 tabIndex={-1}>{exercise.title}</h1><p className="placement-line">{placementLine(exercise)}</p><div className="detail"><p>{exercise.statement}</p><pre>{exercise.prototype}</pre><p>Fonctions autorisées : <code>{exercise.allowedFunctions.join(', ')||'aucune'}</code></p><p className="footnote">{exercise.source} · {exercise.license} · v{exercise.version}</p>{!exercise.available?<p className="notice">Ce contenu est prévu pour une prochaine version.</p>:<>{exercise.prerequisites.length>0&&<div className="notice"><strong>Notions utiles (suggestions facultatives)</strong><p>{exercise.prerequisites.map((id:string)=>data.skills.find((s:any)=>s.id===id)?.title??id).join(', ')}. Tu peux commencer directement cet exercice, en Libre, Normal ou Hard.</p></div>}<div className="mode-grid">{(['free','timed_normal','timed_hard'] as Mode[]).map(mode=><button key={mode} disabled={busy} onClick={()=>start(exercise,mode)}><strong>{modeNames[mode]}</strong><small>{mode==='free'?'À ton rythme, avec aide':mode==='timed_normal'?`${exercise.normalTimeTarget/60} min conseillées · avec aide`:`${exercise.hardTimeTarget/60} min · sans aide`}</small></button>)}</div></>}</div></>:page==='now'?<><p className="eyebrow">TON PROCHAIN PAS</p><h1 tabIndex={-1}>Bonjour {nickname}.</h1><p className="intro">{examLine(data.profile.targetDate)??'Un exercice utile. Un peu plus de clarté.'}</p>{recommendation}<div className="quiet-progress"><div><small>Préparation examen · estimation prudente</small><p>{data.progress.solid} compétences stables sur {data.progress.total} · incertitude {pct(data.progress.uncertainty)}</p></div><button className="text-button" onClick={()=>go({page:'progress'})}>Voir mon parcours →</button></div></>:page==='learn'&&section?<><p className="eyebrow">CONSTRUIRE, COMPRENDRE, RETENIR</p><select className="mobile-sections" aria-label="Rubrique Apprendre" value={section} onChange={e=>go({page:'learn',section:e.target.value as Section})}>{SECTIONS.map(x=><option key={x} value={x}>{SECTION_LABELS[x]}</option>)}</select><h1 tabIndex={-1}>{SECTION_LABELS[section]}</h1><p className="intro">{sectionIntro[section]}</p>{section==='preparation-c'?<ExamPrepMap data={data} onOpenExercise={open} axis={route.axis} onAxis={(axis:string|null)=>go({page:'learn',section:'preparation-c',axis:axis??undefined},{replace:true})}/>:section==='entrainement'||section==='revisions'||section==='faiblesses'?<>{section==='entrainement'&&<div className="row choose-row"><button disabled={busy} onClick={()=>challenge('classic')}>Choisir pour moi</button><button disabled={busy} onClick={()=>challenge('random')}>Tirer au hasard</button></div>}<TrainingCatalog key={section} data={data} section={section} track={route.track} level={route.level} routed={section==='entrainement'} onRoute={(track,level)=>go({page:'learn',section:'entrainement',track,level})} onOpen={open} onNext={()=>go({page:'now'})} badge={color=><Badge color={color}/>}/><p className="legend"><Badge color="gray"/><Badge color="red"/><Badge color="green"/></p></>:section==='lecons'?<Lessons data={data} selectedId={route.lessonId} onSelect={(id:string|null)=>id?go({page:'learn',section:'lecons',lessonId:id}):leave({page:'learn',section:'lecons'})} busy={busy} action={action} onExercise={open}/>:<SessionIntro kind="sprint" data={data} busy={busy} action={action} onStart={openSession} onReview={reviewSession}/>}</>:page==='progress'?<Progress data={data} onAttempt={(id:string)=>go({page:'progress',attemptId:id})}/>:page==='account'?<Account user={user} onLogout={logout} onImported={load} data={data} action={action} canQuit={canQuit} working={working}/>:<SessionIntro kind="simulation" data={data} busy={busy} action={action} onStart={openSession} onReview={reviewSession}/>}
 </main></div><ShortcutsHelp open={helpOpen} onClose={()=>setHelpOpen(false)}/></div>;
}
// Dernier code saisi par attempt : un atelier remonté (Retour puis Avant) ne doit pas repartir d'un état serveur périmé.
const typedDrafts=new Map<string,string>();
const autoOpened=new Set<string>();
function Editor({attempt:a,exercise:e,serverNow,busy,action,refresh,onBack,onNext,onLesson,inSession=false,flushRef}:any){
 const initialCode=useRef(a.status==='finished'||a.workspace?.mode==='ide'?a.code:typedDrafts.get(a.id)??a.code),[ide,setIde]=useState(a.workspace?.mode==='ide'),[idePanel,setIdePanel]=useState(false),[ideNotice,setIdeNotice]=useState(''),[ideError,setIdeError]=useState(''),[ideForceable,setIdeForceable]=useState(false),[conflict,setConflict]=useState<WorkspaceConflict|null>(null),[prefs]=useEditorPrefs(),[save,setSave]=useState('Sauvegardé'),[hint,setHint]=useState<any>(null),[tick,setTick]=useState(Date.now()),[showSolution,setShowSolution]=useState(false);const latest=useRef(initialCode.current),pending=useRef(Promise.resolve()),timer=useRef<ReturnType<typeof setTimeout>|null>(null);const editorRef=useRef<CodeEditorHandle>(null);const offset=useRef(serverNow-Date.now());const finished=a.status==='finished',restricted=a.mode==='timed_hard'||a.mode==='simulation';
 useEffect(()=>{const t=setInterval(()=>setTick(Date.now()),1000);return()=>clearInterval(t);},[]);
 async function persist(value:string,updateFlush=false){setSave('Enregistrement…');pending.current=pending.current.catch(()=>{}).then(()=>api('/attempts/'+a.id+'/draft',{code:value},{updateFlush})).then((d:any)=>{if(d.finished)setSave('Tentative terminée');else if(latest.current===value)setSave('Sauvegardé');}).catch((e:any)=>{if(e?.status===409&&(e.data?.error==='IDE_MODE'||e.message==='IDE_MODE')){void adoptIde();return;}setSave('Non enregistré : '+e.message);throw e;});await pending.current;}
 const ideRef=useRef(ide),busyRef=useRef(busy),syncing=useRef<Promise<void>|null>(null),openAfter=useRef<EditorId|null>(null),syncRef=useRef<(o?:{updateFlush?:boolean;strict?:boolean})=>Promise<void>>(async()=>{});
 ideRef.current=ide;busyRef.current=busy;
 // setRemote ne change rien si le document affiché est déjà identique : on l'appelle toujours.
 function applyIdeCode(code:unknown){typedDrafts.delete(a.id);if(typeof code==='string'){latest.current=code;editorRef.current?.setRemote(code);}}
 // Un autre onglet a activé le mode IDE : le fichier sur disque fait foi, les frappes de cet onglet ne partent plus.
 async function adoptIde(){ideRef.current=true;setIde(true);setIdePanel(true);setIdeNotice('Cet atelier est passé en mode IDE depuis un autre onglet. Tes dernières frappes ici n’ont peut-être pas été enregistrées : le fichier sur disque fait foi.');setSave('Mode IDE');await syncNow();}
 function syncNow(options:{updateFlush?:boolean;strict?:boolean}={}):Promise<void>{
  if(!ideRef.current)return Promise.resolve();
  if(syncing.current&&!options.updateFlush&&!options.strict)return syncing.current;
  let job:Promise<void>|undefined;
  job=(async()=>{
   try{
    const r=await workspaceSync(a.id,{updateFlush:options.updateFlush});
    applyIdeCode(r.code);
    if(r.mode==='app'){ideRef.current=false;setIde(false);setIdePanel(false);setIdeNotice('Le mode IDE a été désactivé depuis un autre onglet.');setSave('Sauvegardé');void refresh?.();return;}
    if(r.changed)setSave('Synchronisé depuis le fichier');
    setIdeError(r.missing?'Le fichier est introuvable sur le disque. Réenregistre-le dans ton éditeur ou reviens à l’éditeur intégré.':'');setIdeForceable(false);
   }catch(err:any){
    // Limiteur serveur (429) : le prochain tour de poll réessaie, sans message.
    if(err?.status===429&&!options.strict)return;
    setIdeError(err.message);setIdeForceable(true);if(options.strict)throw err;
   }
   finally{if(syncing.current===job)syncing.current=null;}
  })();
  syncing.current=job;return job;
 }
 syncRef.current=syncNow;
 const backgroundSaves=useRef(new Set<Promise<unknown>>());
 const flush=async(updateFlush=false)=>{if(timer.current){clearTimeout(timer.current);timer.current=null;}await pending.current.catch(()=>{});await Promise.allSettled([...backgroundSaves.current]);if(!finished){if(ideRef.current){await syncing.current?.catch(()=>{});await syncNow({updateFlush,strict:true});}else await persist(latest.current,updateFlush);}};
 const updateEditor=useRef({finished,restricted,flush});
 updateEditor.current={finished,restricted,flush};
 useLayoutEffect(()=>registerUpdateParticipant({
  blocked:()=>!updateEditor.current.finished&&updateEditor.current.restricted,
  // Two tabs can edit the same attempt. Do not race two different drafts into one row.
  remoteBlocked:()=>!updateEditor.current.finished,
  flush:()=>updateEditor.current.flush(true),
 }),[]);
 useEffect(()=>{
  const saveBackground=(unmounting=false)=>{
   if(finished||updateLocked())return;
   if(ideRef.current){if(unmounting)void refresh?.();return;}
   const done=trackUpdateAction(),sent=latest.current;
   const request=fetch('/api/attempts/'+a.id+'/draft',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code:sent}),keepalive:true});
   backgroundSaves.current.add(request);
   void request.then(async response=>{
    if(!unmounting||!response.ok)return;
    // Le brouillon est enregistré : l'état serveur devient la référence pour le prochain montage.
    await refresh?.();
    if(typedDrafts.get(a.id)===sent)typedDrafts.delete(a.id);
   }).catch(()=>{}).finally(()=>{backgroundSaves.current.delete(request);done();});
  };
  const saveOnHide=()=>{if(document.visibilityState==='hidden')saveBackground();};
  document.addEventListener('visibilitychange',saveOnHide);
  return()=>{document.removeEventListener('visibilitychange',saveOnHide);if(timer.current)clearTimeout(timer.current);saveBackground(true);};
 },[a.id,finished]);
 const change=(value:string)=>{if(updateLocked()||ideRef.current)return;latest.current=value;typedDrafts.set(a.id,value);setSave('Modifications…');if(timer.current)clearTimeout(timer.current);timer.current=setTimeout(()=>{persist(value).catch(()=>{});},650);};
 if(flushRef)flushRef.current=flush;
 useEffect(()=>{
  if(!ide||finished)return;
  const poll=()=>{if(updateLocked()||busyRef.current||document.visibilityState==='hidden')return;void syncRef.current();};
  const timerId=setInterval(poll,2000);
  window.addEventListener('focus',poll);document.addEventListener('visibilitychange',poll);
  return()=>{clearInterval(timerId);window.removeEventListener('focus',poll);document.removeEventListener('visibilitychange',poll);};
 },[ide,finished,a.id]);
 const enableIde=(resolve?:WorkspaceResolve,openWith?:EditorId|null)=>action(async()=>{
  setIdeError('');setIdeForceable(false);setConflict(null);
  if(openWith!==undefined)openAfter.current=openWith;
  await flush();
  try{
   const d=await workspaceEnable(a.id,{code:latest.current,resolve});
   applyIdeCode(d.attempt.code);ideRef.current=true;setIde(true);setIdePanel(true);const notes=[...(d.warnings??[]).filter(w=>typeof w==='string'),...(d.backup?['Une sauvegarde de l’autre version a été créée : '+d.backup]:[])];setIdeNotice(notes.join(' '));
   const target=openAfter.current;openAfter.current=null;
   if(target)await workspaceOpen(a.id,target).catch((err:any)=>setIdeError(err.message));
  }catch(err:any){const found=workspaceConflict(err);if(found){setConflict(found);return;}openAfter.current=null;throw err;}
 });
 const disableIde=(force=false)=>action(async()=>{
  setIdeError('');
  try{
   const d=await workspaceDisable(a.id,{force});
   applyIdeCode(d.attempt.code);ideRef.current=false;setIde(false);setIdePanel(false);setIdeForceable(false);setIdeNotice('');setSave('Sauvegardé');
  }catch(err:any){setIdeError(err.message);setIdeForceable(true);}
 });
 useEffect(()=>{
  const age=Date.now()+offset.current-Date.parse(a.startedAt);
  if(prefs.autoOpenIde&&prefs.externalEditor&&!finished&&!ideRef.current&&a.runs.length===0&&age<15000&&!autoOpened.has(a.id)){autoOpened.add(a.id);void enableIde(undefined,prefs.externalEditor as EditorId);}
 },[]);
 const elapsed=finished?a.durationSeconds:Math.max(0,Math.floor((tick+offset.current-Date.parse(a.startedAt))/1000)),expired=a.timeTargetSeconds&&elapsed>a.timeTargetSeconds;
 useEffect(()=>{if(a.mode==='timed_hard'&&expired&&!finished&&!busy){flush().then(()=>refresh()).catch(()=>refresh());}},[!!expired,finished]);
 const run=()=>action(async()=>{await flush();await api('/attempts/'+a.id+'/run',{code:latest.current});});
 const finish=(abandon=false)=>action(async()=>{await flush();await api('/attempts/'+a.id+'/finish',{abandon});});
 const last=a.runs.at(-1);
 return <>{!inSession&&<button className="text-button back" onClick={()=>action(async()=>{if(!finished)await flush();onBack();})}>← {finished?'Retour':'Quitter l’atelier · tentative conservée'}</button>}<div className="row between editor-heading"><div><p className="eyebrow">ATELIER C / {modeNames[a.mode as Mode].toUpperCase()}</p><h1 tabIndex={-1}>{e.title}</h1></div><div className={'timer '+(expired?'overtime':'')}><strong>{duration(elapsed)}</strong><small>{a.timeTargetSeconds?`objectif ${duration(a.timeTargetSeconds)}${expired?' · hors délai':''}`:'à ton rythme'}</small></div></div>
 {finished?<div className={'result-banner '+(a.correct?'success':'failure')}><div><h2>{a.mode==='simulation'?'Tentative enregistrée.':a.correct?'Ça fonctionne.':'Une piste pour la suite.'}</h2><p>{a.mode==='simulation'?'Soumission enregistrée. Le bilan sera disponible à la fin de la simulation.':a.correct?'La preuve est enregistrée. Elle affine ton niveau sans déclarer la compétence acquise en une seule fois.':'La tentative est enregistrée. Les erreurs aideront à choisir le prochain effort.'}</p></div>{a.mode!=='simulation'&&!inSession&&<button className="primary" onClick={onNext}>Voir la suite →</button>}</div>:expired&&<p className="notice">{a.mode==='timed_hard'?'Le délai est dépassé. Ton code est conservé ; termine pour consulter le bilan.':'L’objectif de temps est dépassé. Tu peux continuer : comprendre reste une preuve utile.'}</p>}
 <div className="atelier"><section className="statement"><h3>Le problème</h3><p>{e.statement}</p><pre className="prototype">{e.prototype}</pre><dl><dt>Fichier attendu</dt><dd>{e.expectedFiles.join(', ')}</dd><dt>Fonctions autorisées</dt><dd>{e.allowedFunctions.join(', ')||'Aucune'}</dd><dt>Compilation</dt><dd><code>cc -Wall -Wextra -Werror</code></dd></dl><h3>Exemples</h3>{e.tests.map((t:any,i:number)=><div className="example" key={i}><small>{t.name}</small><pre>{t.args.length?JSON.stringify(t.args)+' → ':''}{JSON.stringify(t.expected)}</pre>{t.stdin!==undefined&&<pre className="example-io">stdin : {JSON.stringify(t.stdin)}</pre>}{t.exitCode!==undefined&&<pre className="example-io">code de retour : {t.exitCode}</pre>}</div>)}<p className="footnote">Sujet original Ft_Next · {e.license}<br/>{e.hiddenCount} tests supplémentaires cachés</p>{!restricted&&!finished&&<div className="help"><h3>Un petit coup de pouce ?</h3><p>Une piste à la fois, pour garder le raisonnement entre tes mains.</p><button disabled={busy} onClick={()=>action(async()=>{await flush();setHint(await api('/attempts/'+a.id+'/help',{}));})}>Indice · niveau {Math.min(4,a.helpLevel+1)}</button>{hint&&<pre className="hint">{hint.text}</pre>}<button className="text-button" onClick={()=>setShowSolution(!showSolution)}>Demander la solution complète</button>{showSolution&&<div className="notice"><p>La solution réduit fortement la preuve de maîtrise de cette tentative.</p><button disabled={busy} onClick={()=>action(async()=>{setHint(await api('/attempts/'+a.id+'/help',{solution:true}));setShowSolution(false);})}>Afficher la solution</button></div>}</div>}</section><section className="code-panel"><div className="editor-bar"><span><Dot color="gray"/> {e.expectedFiles[0]}</span>{!finished&&<div className="editor-tools">{!ide&&<><button type="button" className="text-button" aria-expanded={idePanel} onClick={()=>setIdePanel(v=>!v)}>Ouvrir dans mon IDE</button><button type="button" className="text-button" aria-keyshortcuts="Control+Alt+H" title="Insérer l’en-tête 42 (Ctrl+Alt+H)" onClick={()=>editorRef.current?.insertHeader()}>En-tête 42</button></>}</div>}<small role="status">{finished?'Tentative enregistrée':save}</small></div><IdePanel attemptId={a.id} ide={ide} restricted={restricted} busy={busy} open={idePanel&&!finished} error={ideError} notice={ideNotice} conflict={conflict} forceable={ideForceable} onEnable={editor=>enableIde(undefined,editor)} onDisable={()=>disableIde(false)} onForce={()=>disableIde(true)} onResolve={resolve=>enableIde(resolve)} onCancelConflict={()=>{setConflict(null);openAfter.current=null;}} onClose={()=>setIdePanel(false)}/><CodeEditor ref={editorRef} initial={initialCode.current} onChange={change} onRun={()=>{if(!finished&&!busy)run();}} onSave={()=>{flush().catch(()=>{});}} locked={updateLocked} features={editorFeatures(a.mode,prefs)} prefs={prefs} fileName={e.expectedFiles[0]} words={e.allowedFunctions} busy={busy} finished={finished} readOnly={ide} banner={ide&&!finished?<div className="ide-banner" role="note">Le fichier sur disque fait foi. Modifie-le dans ton éditeur : il se synchronise ici toutes les 2 secondes.</div>:undefined}/><div className="editor-actions"><small>Tab : indenter · Échap puis Tab : sortir · Ctrl Entrée : tester</small>{!finished&&<div className="row"><button disabled={busy||a.mode==='timed_hard'&&!!expired} className="primary" onClick={run}>{busy?'Compilation…':'Compiler et tester'}</button><button disabled={busy||!a.runs.length} onClick={()=>finish()}>Terminer</button></div>}</div><div className="results" aria-live="polite"><h3>{restricted&&!finished?'Soumissions':'Résultats des tests'}</h3>{!last?<p>Ton code sera compilé et exécuté dans un conteneur isolé.</p>:last.received?<p>Soumission enregistrée. Le détail sera révélé à la fin {a.mode==='simulation'?'de la simulation':'de la tentative'}.</p>:<><p className={last.correct?'positive':'negative'}>{last.correct?'Tous les tests sont réussis.':last.category?.replaceAll('_',' ')}</p>{!last.correct&&!restricted&&e.lessonId&&onLesson&&<button className="text-button" onClick={()=>action(async()=>{await flush();onLesson(e.lessonId);})}>Revoir la notion · micro-leçon →</button>}{last.compileOutput&&<pre className="compiler-output">{last.compileOutput}</pre>}{last.cases.map((c:any,i:number)=><div className="test-result" key={i}><span className={c.passed?'positive':'negative'}>{c.passed?'✓':'×'}</span><div><strong>{c.name}</strong>{!c.passed&&!c.hidden&&<pre>Attendu : {JSON.stringify(c.expected)}{'\n'}Obtenu : {JSON.stringify(c.actual)}{c.stderr?'\n'+c.stderr:''}</pre>}{!c.passed&&c.error&&<small>{c.error.replaceAll('_',' ')}</small>}</div></div>)}</>}</div></section></div>{!finished&&<button className="text-button abandon" disabled={busy} onClick={()=>finish(true)}>Terminer sans réussite</button>}
 </>;
}
function Progress({data,onAttempt}:any){const p=data.progress;return <><p className="eyebrow">DES PREUVES, PAS DES POINTS</p><h1 tabIndex={-1}>Ton parcours.</h1><p className="intro">Ce qui tient, ce qui reste à vérifier.</p><div className="progress-summary"><div><small>Couverture prudente pour l’examen</small><h2>{pct(p.readiness)}</h2><p>Estimation, pas une prédiction de note.<br/>Incertitude actuelle : {pct(p.uncertainty)}.</p></div><div><strong>{p.solid}</strong><small>compétences stables</small></div><div><strong>{p.fragile}</strong><small>à consolider</small></div><div><strong>{p.untested}</strong><small>à calibrer</small></div></div><div className="dimensions">{[['Maîtrise',p.mastery],['Rétention',p.retention],['Transfert',p.transfer],['Robustesse',p.robustness]].map(([label,n]:any)=><div key={label}><div className="row between"><span>{label}</span><small>{pct(n)}</small></div><progress aria-label={label} value={n} max="1"/></div>)}</div><h2>Compétences</h2>{(()=>{const row=(s:any)=><div key={s.id}><span><Dot color={s.color}/>{s.title}</span><small>{s.attemptCount?s.successCount+' réussites / '+s.attemptCount+' tentatives':'Historique à confirmer'}</small></div>;const tried=data.skills.filter((s:any)=>s.attemptCount),untried=data.skills.filter((s:any)=>!s.attemptCount);return <>{tried.length?<div className="skill-list">{tried.map(row)}</div>:<p>Aucune compétence travaillée pour l’instant : tes premières tentatives apparaîtront ici.</p>}{untried.length>0&&<details className="skill-more"><summary>{untried.length} compétence{untried.length>1?'s':''} sans historique</summary><div className="skill-list">{untried.map(row)}</div></details>}</>;})()}<h2>Historique des tentatives</h2>{!data.attempts.some((a:any)=>a.finishedAt)?<p>Ta première tentative terminée apparaîtra ici.</p>:<div className="history">{[...data.attempts].filter((a:any)=>a.finishedAt).reverse().map((a:any)=><button key={a.id} onClick={()=>onAttempt(a.id)}><span><Dot color={a.correct?'green':'red'}/>{data.catalog.find((e:any)=>e.id===a.exerciseId).title}</span><small>{new Date(a.startedAt).toLocaleString('fr-FR')} · {modeNames[a.mode as Mode]} · {duration(a.durationSeconds)}</small><span>{a.correct?'Réussi':'À reprendre'} →</span></button>)}</div>}<h2>Erreurs récurrentes</h2>{data.mistakes.length?<div className="skill-list">{data.mistakes.filter((m:any)=>m.count>=2).map((m:any)=><div key={m.skillId+m.type}><span>{data.skills.find((s:any)=>s.id===m.skillId)?.title} · {m.type.replaceAll('_',' ')}</span><small>{m.count} tentatives concernées</small></div>)}</div>:<p>Pas encore de motif récurrent observé.</p>}</>;}
function Account({user,onLogout,onImported,data,action,canQuit,working}:any){return <><p className="eyebrow">TON ESPACE</p><h1 tabIndex={-1}>Compte et réglages</h1><div className="detail"><h2>{user.username}</h2><p>Ce profil est local à cet ordinateur. Ton historique, ta progression et tes tentatives restent séparés par blaze.</p><p className="footnote">Cette édition ne possède pas de mot de passe. Sur un ordinateur partagé, quelqu’un qui entre le même blaze peut ouvrir le même profil.</p><button className="text-button" onClick={onLogout}>Changer de blaze</button></div><div className="detail"><ThemePicker/><p className="footnote">Le thème s’applique tout de suite et reste mémorisé sur cet ordinateur.</p></div><EditorSettings/><ExternalIdeSettings/><ExamDate data={data} action={action}/><Backup onImported={onImported}/>{canQuit&&<div className="detail"><h2>Arrêter Ft_Next</h2><p>Ferme le service local lancé par Ft_Next. Ta progression enregistrée reste sur cet ordinateur.</p><QuitControl working={working}/></div>}</>;}

function EditorSettings(){
 const [prefs,set]=useEditorPrefs();
 return <div className="detail editor-settings"><h2>Éditeur</h2><p>Ces réglages restent sur cet ordinateur et dans ce navigateur.</p>
  <div className="settings-grid">
   <label>Raccourcis<select aria-label="Raccourcis de l’éditeur" value={prefs.keymap} onChange={ev=>set({keymap:ev.target.value as Keymap})}>{KEYMAPS.map(k=><option key={k.id} value={k.id}>{k.label}</option>)}</select></label>
   <label>Police<select aria-label="Police de l’éditeur" value={prefs.fontFamily} onChange={ev=>set({fontFamily:ev.target.value as EditorFont})}>{EDITOR_FONTS.map(f=><option key={f.id} value={f.id}>{f.label}</option>)}</select></label>
   <label>Taille<select aria-label="Taille de police" value={prefs.fontSize} onChange={ev=>set({fontSize:Number(ev.target.value)})}>{Array.from({length:FONT_SIZE_MAX-FONT_SIZE_MIN+1},(_,i)=>FONT_SIZE_MIN+i).map(n=><option key={n} value={n}>{n} px</option>)}</select></label>
  </div>
  <label className="check"><input type="checkbox" checked={prefs.wrap} onChange={ev=>set({wrap:ev.target.checked})}/> Retour à la ligne</label>
  <label className="check"><input type="checkbox" checked={prefs.autoClose} onChange={ev=>set({autoClose:ev.target.checked})}/> Fermer automatiquement les parenthèses, accolades et guillemets</label>
  <label className="check"><input type="checkbox" checked={prefs.autocomplete} onChange={ev=>set({autocomplete:ev.target.checked})}/> Proposer une complétion (mots-clés C, fonctions autorisées)</label>
  <p className="footnote">En Hard et en simulation, la fermeture automatique et la complétion sont toujours désactivées.</p>
  <h3>En-tête 42</h3>
  <div className="settings-grid">
   <label>Login<input aria-label="Login pour l’en-tête 42" value={prefs.login} maxLength={64} autoComplete="off" onChange={ev=>set({login:ev.target.value})}/></label>
   <label>E-mail<input aria-label="E-mail pour l’en-tête 42" value={prefs.email} maxLength={64} autoComplete="off" onChange={ev=>set({email:ev.target.value})}/></label>
  </div>
  <p className="footnote">Le bouton « En-tête 42 » (ou Ctrl+Alt+H) insère l’en-tête au début du fichier, ou met à jour sa ligne « Updated » s’il existe déjà. Sans valeur, « marvin » est utilisé.</p>
 </div>;
}

// Jours restants avant la date d'examen (0 le jour J), ou null sans date à venir.
export function daysUntil(date:string|null){if(!date)return null;const today=new Date();today.setHours(0,0,0,0);const days=Math.round((new Date(date+'T00:00:00').getTime()-today.getTime())/86400_000);return days<0?null:days;}

function ExamDate({data,action}:any){
 const saved=data.profile.targetDate??'',[value,setValue]=useState(saved);const days=daysUntil(saved||null);
 return <div className="detail"><h2>Date d’examen</h2><p>À l’approche de cette date, les recommandations donnent plus de poids aux exercices les plus utiles pour l’examen et aux révisions dues.</p>
  <div className="row"><input type="date" aria-label="Date d’examen" value={value} onChange={e=>setValue(e.target.value)}/><button className="primary" disabled={!value||value===saved} onClick={()=>action(async()=>{await api('/profile',{targetDate:value});})}>Enregistrer</button>{saved&&<button className="text-button" onClick={()=>action(async()=>{await api('/profile',{targetDate:null});setValue('');})}>Retirer</button>}</div>
  {saved&&<p className="footnote">{days===null?'Cette date est passée.':days===0?'C’est aujourd’hui. Bon courage !':`Examen dans ${days} jour${days>1?'s':''}.`}</p>}
 </div>;
}

function Backup({onImported}:{onImported:()=>Promise<unknown>}){
 const [file,setFile]=useState<{name:string;data:any}|null>(null),[message,setMessage]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 async function pick(e:React.ChangeEvent<HTMLInputElement>){
  const f=e.target.files?.[0];e.target.value='';setMessage('');setError('');if(!f)return;
  try{const data=JSON.parse(await f.text());if(!isSupportedBackupApp(data?.app)||!data.state)throw new Error();setFile({name:f.name,data});}
  catch{setError('Ce fichier n’est pas une sauvegarde Ft_Next.');}
 }
 async function confirm(){
  if(!file)return;setBusy(true);setError('');
  try{const d=await api('/import',file.data);await onImported();setMessage(`Progression importée : ${d.attempts} tentatives restaurées.`);setFile(null);}
  catch(e:any){setError(e.message);}finally{setBusy(false);}
 }
 return <div className="detail"><h2>Sauvegarde</h2><p>Exporte ta progression dans un fichier pour la garder à l’abri ou la retrouver sur un autre ordinateur.</p>
  <div className="row"><a className="primary" href="/api/export" download>Exporter ma progression</a><label className="text-button">Importer une sauvegarde…<input type="file" accept="application/json,.json" hidden onChange={pick}/></label></div>
  {file&&<div className="notice"><p>Importer <strong>{file.data.username??'ce profil'}</strong>{file.data.exportedAt?' (sauvegarde du '+new Date(file.data.exportedAt).toLocaleString('fr-FR')+')':''} remplacera toute la progression actuelle de ce blaze.</p><div className="row"><button className="primary" disabled={busy} onClick={confirm}>{busy?'Import…':'Remplacer ma progression'}</button><button className="text-button" disabled={busy} onClick={()=>setFile(null)}>Annuler</button></div></div>}
  {message&&<p className="footnote">{message}</p>}{error&&<p role="alert" className="error">{error}</p>}
 </div>;
}

function examLine(date:string|null){const days=daysUntil(date);return days===null?null:days===0?'Examen aujourd’hui. Un dernier échauffement ?':`Examen dans ${days} jour${days>1?'s':''}. Un exercice utile à la fois.`;}
