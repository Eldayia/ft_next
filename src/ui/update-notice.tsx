import React, {useEffect, useRef, useState, useSyncExternalStore} from 'react';
import {UpdateApiError,updateApi} from './api';
import {getUpdateCoordinator,updateCoordinationError} from './update-coordination';

interface UpdateInfo {
  currentVersion:string;
  latestVersion?:string;
  releaseUrl?:string;
  available:boolean;
  supported:boolean;
  unsupportedReason?:string;
  offerId?:string;
  cachedUntil:number;
  activeJob?:UpdateJob;
}
interface Health {app:string;status:string;version:number;appVersion:string;instanceId:string}
interface UpdateJob {id:string;targetVersion:string;phase:string;downloadedBytes?:number;totalBytes?:number;errorCode?:string}
interface PreparedUpdate {jobId:string;targetVersion:string}
export const preparedUpdateKey='ft-next:prepared-update';
export function parsePreparedUpdate(value:string|null):PreparedUpdate|null{
  try{
    const data=JSON.parse(value??'null');
    return data&&typeof data.jobId==='string'&&data.jobId.length>0&&data.jobId.length<=256
      &&typeof data.targetVersion==='string'&&/^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(data.targetVersion)
      ?{jobId:data.jobId,targetVersion:data.targetVersion}:null;
  }catch{return null;}
}
function readPreparedUpdate(){
  try{return parsePreparedUpdate(localStorage.getItem(preparedUpdateKey));}catch{return null;}
}
function activePreparedUpdate(info:UpdateInfo):PreparedUpdate|null{
  const job=info.activeJob;
  return job&&!['committed','rolled-back','failed'].includes(job.phase)
    ?parsePreparedUpdate(JSON.stringify({jobId:job.id,targetVersion:job.targetVersion})):null;
}
function unsupportedExplanation(reason?:string){
  const reasons:Record<string,string>={
    SOURCE_CHECKOUT:'Installation depuis les sources : utilise Git ou une installation manuelle.',
    UNSUPERVISED:'Ft_Next doit être démarré par son lanceur pour permettre un redémarrage automatique.',
    UNSUPPORTED_PLATFORM:'Ce système ou cette architecture ne dispose pas de mise à jour automatique.',
    INVALID_INSTALLATION:'Les métadonnées de cette installation sont absentes ou invalides.',
    SERVICE_MISMATCH:'Les services locaux ont changé ; une migration manuelle est nécessaire.',
    UPDATE_METADATA_UNAVAILABLE:'Les informations de publication sont injoignables ou n’ont pas pu être vérifiées.',
  };
  return reason?reasons[reason]??reason:'Une installation manuelle est nécessaire.';
}
const phases:Record<string,string>={
  downloading:'Téléchargement de la mise à jour…',
  verifying:'Vérification de la mise à jour…',
  extracting:'Préparation des fichiers…',
  staged:'Préparation terminée. Sauvegarde des onglets…',
  draining:'Arrêt des actions en cours…',
  switching:'Redémarrage de Ft_Next…',
  checking:'Vérification du redémarrage…',
  committed:'Vérification de la nouvelle version…',
};
export function safeReleaseUrl(value?:string){
  try{
    const url=new URL(value??'');
    return url.protocol==='https:'&&!url.username&&!url.password?url.href:undefined;
  }catch{return undefined;}
}
function pause(ms:number,signal:AbortSignal){
  return new Promise<void>((resolve,reject)=>{
    if(signal.aborted){reject(new Error('Mise à jour interrompue.'));return;}
    const abort=()=>{clearTimeout(timer);reject(new Error('Mise à jour interrompue.'));};
    const timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve();},ms);
    signal.addEventListener('abort',abort,{once:true});
  });
}
function validHealth(value:Health):boolean{
  return value?.app==='Ft_Next'&&value.status==='ok'&&value.version===1&&typeof value.appVersion==='string'&&typeof value.instanceId==='string'&&!!value.instanceId;
}
// Version proposée tant que la notice est affichée ; lue par l'indicateur de l'en-tête.
let availableVersion:string|null=null;
const availabilityListeners=new Set<()=>void>();
function publishAvailability(version:string|null){
  if(version===availableVersion)return;
  availableVersion=version;
  for(const listener of availabilityListeners)listener();
}
export function useUpdateAvailability(){
  return useSyncExternalStore(listener=>{availabilityListeners.add(listener);return()=>{availabilityListeners.delete(listener);};},()=>availableVersion,()=>null);
}

export function UpdateNotice() {
  const [info,setInfo]=useState<UpdateInfo|null>(null);
  const [consent,setConsent]=useState(false),[running,setRunning]=useState(false);
  const [status,setStatus]=useState(''),[error,setError]=useState('');
  const [progress,setProgress]=useState<{downloaded:number;total?:number}|null>(null);
  const [uncertain,setUncertain]=useState(false);
  const operation=useRef<AbortController|null>(null),mounted=useRef(true),inFlight=useRef(false);
  const uncertainRecovery=useRef<(()=>void)|null>(null);
  const [resume,setResume]=useState<PreparedUpdate|null>(readPreparedUpdate);
  const prepared=useRef<PreparedUpdate|null>(resume);
  function remember(value:PreparedUpdate){
    prepared.current=value;setResume(value);
    // Persist only the opaque identifier and consent target, never a capability.
    localStorage.setItem(preparedUpdateKey,JSON.stringify(value));
  }
  function forget(jobId:string){
    try{if(readPreparedUpdate()?.jobId===jobId)localStorage.removeItem(preparedUpdateKey);}catch{}
    if(prepared.current?.jobId===jobId){prepared.current=null;setResume(null);}
  }
  useEffect(()=>{
    mounted.current=true;
    const controller=new AbortController();
    updateApi('/updates',controller.signal).then(data=>{
      if(mounted.current&&typeof data?.available==='boolean'){
        setInfo(data);
        const active=activePreparedUpdate(data);
        if(active)remember(active);
        else if(data.activeJob&&['committed','rolled-back','failed'].includes(data.activeJob.phase))forget(data.activeJob.id);
      }
    }).catch(()=>{});
    const saved=prepared.current;
    if(saved)updateApi('/updates/jobs/'+encodeURIComponent(saved.jobId),controller.signal).then(job=>{
      if(mounted.current&&!inFlight.current&&job.id===saved.jobId&&['committed','rolled-back','failed'].includes(job.phase))forget(saved.jobId);
    }).catch(error=>{
      if(mounted.current&&!inFlight.current&&error instanceof UpdateApiError&&error.status===404)forget(saved.jobId);
    });
    const storage=(event:StorageEvent)=>{
      if(event.key!==preparedUpdateKey||inFlight.current)return;
      prepared.current=readPreparedUpdate();setResume(prepared.current);
    };
    window.addEventListener('storage',storage);
    return()=>{
      mounted.current=false;controller.abort();operation.current?.abort();uncertainRecovery.current?.();
      window.removeEventListener('storage',storage);
    };
  },[]);

  async function start(){
    if(inFlight.current)return;
    inFlight.current=true;
    setConsent(false);setRunning(true);setError('');setProgress(null);
    const controller=new AbortController(),signal=controller.signal;
    const consentVersion=resume?.targetVersion??info?.latestVersion;
    operation.current=controller;
    // Bound all requests, including a hung server, and cancel on unmount.
    const deadline=setTimeout(()=>controller.abort(),10*60_000);
    try{
      const coordinator=getUpdateCoordinator();
      if(!coordinator||updateCoordinationError())throw new Error(updateCoordinationError());
      if(!navigator.onLine)throw new Error('Hors connexion : reconnecte-toi avant de mettre à jour.');
      setStatus('Recherche de la version et préparation…');
      const offer:UpdateInfo=await updateApi('/updates',signal);
      setInfo(offer);
      const active=activePreparedUpdate(offer);
      if(offer.activeJob&&!active)forget(offer.activeJob.id);
      const saved=active??readPreparedUpdate()??prepared.current;
      if(saved){prepared.current=saved;setResume(saved);}
      if(!offer.supported)throw new Error(unsupportedExplanation(offer.unsupportedReason));
      if(!saved&&(!offer.available||!offer.offerId))throw new Error('Cette version n’est plus proposée. Recherche à nouveau une mise à jour.');
      const targetVersion=saved?.targetVersion??offer.latestVersion;
      // Consent is for this version only; never silently substitute a newer offer.
      if(targetVersion!==consentVersion)throw new Error('La version proposée a changé. Confirme à nouveau la mise à jour.');
      const before:Health=await updateApi('/health',signal);
      if(!validHealth(before))throw new Error('Impossible d’identifier le service courant. Recharge la page avant de réessayer.');
      const {token}=await updateApi('/updates/control',signal);
      if(typeof token!=='string'||!token)throw new Error('Autorisation de mise à jour invalide.');
      const {jobId}=saved??await updateApi('/updates/prepare',signal,{offerId:offer.offerId},token);
      if(typeof jobId!=='string'||!jobId)throw new Error('Préparation de mise à jour invalide.');
      remember({jobId,targetVersion:targetVersion!});
      while(true){
        const job:UpdateJob=await updateApi('/updates/jobs/'+encodeURIComponent(jobId),signal);
        if(job.id!==jobId||job.targetVersion!==targetVersion)throw new Error('La préparation ne correspond pas à la version consentie.');
        if(job.phase==='failed'||job.phase==='rolled-back'){forget(jobId);throw new Error(`La mise à jour a échoué${job.errorCode?' ('+job.errorCode+')':''}. L’installation n’a pas été remplacée ou a été restaurée.`);}
        if(!phases[job.phase])throw new Error('Phase de mise à jour inconnue.');
        setStatus(phases[job.phase]);
        setProgress(typeof job.downloadedBytes==='number'?{downloaded:job.downloadedBytes,total:job.totalBytes}:null);
        if(job.phase==='staged')break;
        if(job.phase!=='downloading'&&job.phase!=='verifying'&&job.phase!=='extracting')throw new Error('Cette préparation est déjà en cours d’application.');
        await pause(600,signal);
      }
      await coordinator.apply(async()=>{
        setProgress(null);setStatus('Brouillons sauvegardés. Redémarrage de Ft_Next…');
        // Capabilities belong to one server instance and must never survive a restart.
        const control=await updateApi('/updates/control',signal);
        if(typeof control.token!=='string'||!control.token)throw new Error('Autorisation de mise à jour invalide.');
        let applyError:unknown;
        try{await updateApi('/updates/apply',signal,{jobId},control.token);}
        catch(error){
          if(error instanceof UpdateApiError&&error.status<500)throw error;
          applyError=error;
        } // A lost response does not prove the apply was rejected.
        const until=Date.now()+90_000;
        while(!signal.aborted&&Date.now()<until){
          const results:[PromiseSettledResult<Health>,PromiseSettledResult<UpdateJob>]=await Promise.allSettled([
            updateApi('/health',signal),updateApi('/updates/jobs/'+encodeURIComponent(jobId),signal),
          ]);
          const healthResult:PromiseSettledResult<Health>=results[0];
          const jobResult:PromiseSettledResult<UpdateJob>=results[1];
          const health:Health|undefined=healthResult.status==='fulfilled'?healthResult.value:undefined;
          const job:UpdateJob|undefined=jobResult.status==='fulfilled'?jobResult.value:undefined;
          const healthy=health!==undefined&&validHealth(health);
          if(job?.id===jobId&&job.targetVersion===targetVersion&&(job.phase==='rolled-back'||job.phase==='failed')){
            setStatus('Retour à la version précédente…');
            if(healthy&&health.appVersion===before.appVersion){
              forget(jobId);
              throw new Error(job.phase==='rolled-back'
                ?`La mise à jour a été annulée. Ft_Next fonctionne sur la version précédente (${health.appVersion}). Tu peux réessayer ou recharger la page.`
                :`Le redémarrage a échoué (${job.errorCode??'erreur inconnue'}). La version précédente fonctionne ; tu peux réessayer ou recharger la page.`);
            }
          }else if(healthy&&health.instanceId!==before.instanceId&&health.appVersion===targetVersion){
              setStatus('Nouvelle version vérifiée. Rechargement…');
              forget(jobId);
              coordinator.reload();
              // Keep every tab locked until navigation destroys this component.
              await new Promise<void>(resolve=>{uncertainRecovery.current=resolve;signal.addEventListener('abort',()=>resolve(),{once:true});});
              return;
          }else if(job&&phases[job.phase])setStatus(phases[job.phase]);
          // Either endpoint can disappear during restart; neither prevents reading the other.
          try{await pause(750,signal);}catch{break;}
        }
        // Outcome unknown: do not re-enable editing against a possibly restarting service.
        if(!mounted.current)return;
        clearTimeout(deadline);
        setUncertain(true);setError('Redémarrage non confirmé. Les éditeurs restent verrouillés. Vérifie le service puis recharge cette page ; ne relance pas une installation à l’aveugle.');
        if(applyError)setStatus('La réponse du service a été perdue.');
        await new Promise<void>(resolve=>{uncertainRecovery.current=resolve;});
      },signal);
    }catch(error){
      if(mounted.current)setError(signal.aborted?'Délai dépassé ou opération interrompue. La mise à jour n’est pas confirmée.':error instanceof Error?error.message:'La mise à jour a échoué.');
    }finally{
      clearTimeout(deadline);
      if(mounted.current){setRunning(false);setStatus('');}
      inFlight.current=false;
    }
  }

  const offeredVersion=info&&(info.available||resume)?resume?.targetVersion??info.latestVersion??null:null;
  useEffect(()=>{publishAvailability(offeredVersion);return()=>publishAvailability(null);},[offeredVersion]);
  if(!info||!info.available&&!resume)return null;
  const link=safeReleaseUrl(info.releaseUrl),supported=info.supported===true&&!updateCoordinationError();
  return <section id="update-notice" tabIndex={-1} className="update-notice" aria-label="Mise à jour de Ft_Next">
    <div className="update-content">
      <p className="update-text">Nouvelle version disponible : <span className="update-version">{resume?.targetVersion??info.latestVersion}</span></p>
      {resume&&!running&&<p>Une préparation est déjà enregistrée. Tu peux la reprendre sans retélécharger les fichiers.</p>}
      {!supported&&<p>La mise à jour automatique n’est pas disponible pour cette installation. {updateCoordinationError()||unsupportedExplanation(info.unsupportedReason)}</p>}
      {supported&&!running&&!consent&&!error&&<button className="primary" onClick={()=>{setError('');setConsent(true);}}>{resume?'Reprendre la mise à jour':'Mettre à jour'}</button>}
      {consent&&<div role="group" aria-label="Consentement à la mise à jour">
        <p>Installer la version {resume?.targetVersion??info.latestVersion} redémarrera Ft_Next et rechargera les onglets. Tes profils et ta progression seront conservés. Les brouillons doivent être sauvegardés ; termine d’abord tout mode Hard ou simulation et quitte les ateliers des autres onglets.</p>
        <button className="primary" onClick={()=>{void start();}}>Confirmer et redémarrer</button>
        <button className="text-button" onClick={()=>setConsent(false)}>Plus tard</button>
      </div>}
      {running&&<p role="status" aria-live="polite">{status}</p>}
      {progress&&<><progress aria-label="Téléchargement de la mise à jour" value={progress.total?progress.downloaded:undefined} max={progress.total||undefined}/><small>{Math.round(progress.downloaded/1024)} Ko téléchargés{progress.total?' / '+Math.round(progress.total/1024)+' Ko':''}</small></>}
      {error&&<p role="alert" className="error">{error}</p>}
      {error&&!running&&supported&&<button onClick={()=>{setError('');setConsent(true);}}>Réessayer la mise à jour</button>}
      {(uncertain||error&&!running)&&<button onClick={()=>window.location.reload()}>Recharger la page</button>}
      {link&&<a className="update-link" href={link} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{supported?'Notes de version →':'Installation manuelle et notes de version →'}</a>}
    </div>
  </section>;
}
