import {trackUpdateAction,updateLocked} from './update-coordination';

export async function api(path:string,body?:unknown,options?:{updateFlush?:boolean}){
  if(body!==undefined&&updateLocked()&&!options?.updateFlush)throw new Error('Mise à jour en cours : les actions sont temporairement verrouillées.');
  // Drafts are awaited by the editor's flush; other mutations must finish before the barrier.
  const done=body!==undefined&&!options?.updateFlush&&!/^\/attempts\/[^/]+\/(draft|workspace\/sync)$/.test(path)?trackUpdateAction():()=>{};
  try{
  let r:Response;
  try{
    r=await fetch('/api'+path,{method:body===undefined?'GET':'POST',headers:body===undefined?{}:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
  }catch{
    throw new Error('Ft_Next est momentanément injoignable. Vérifie que le service fonctionne puis réessaie.');
  }
  let data:any;
  try{data=await r.json();}
  catch{
    throw new Error(r.ok?'Réponse invalide du service Ft_Next.':`Le service Ft_Next a répondu avec une erreur (${r.status}).`);
  }
  if(!r.ok)throw Object.assign(new Error(data.error??`Le service Ft_Next a répondu avec une erreur (${r.status}).`),{status:r.status,data});
  return data;
  }finally{done();}
}

export class UpdateApiError extends Error{
  constructor(readonly code:string,message:string,readonly status:number){super(message);}
}
export async function updateApi(path:string,signal:AbortSignal,body?:unknown,token?:string){
  let response:Response;
  try{
    response=await fetch('/api'+path,{
      method:body===undefined?'GET':'POST',cache:'no-store',signal:AbortSignal.any([signal,AbortSignal.timeout(8000)]),
      headers:body===undefined?{}:{'Content-Type':'application/json','X-Ft-Next-Update-Token':token??''},
      body:body===undefined?undefined:JSON.stringify(body),
    });
  }catch(error){
    if(signal.aborted)throw error;
    throw new Error('Ft_Next est injoignable. La mise à jour ne peut pas être confirmée hors connexion.');
  }
  let data:any;
  try{data=await response.json();}catch{throw new Error('Réponse de mise à jour invalide.');}
  if(!response.ok){
    const code=data.code??data.errorCode??data.error;
    const messages:Record<string,string>={
      OFFER_EXPIRED:'Cette proposition a expiré. Réessaie pour rechercher la dernière version.',
      UPDATE_BUSY:'Une mise à jour est déjà en cours. Réessaie plus tard.',
      UNSUPPORTED_INSTALLATION:'Cette installation ne permet pas la mise à jour automatique. Utilise les notes de version pour une installation manuelle.',
    };
    throw new UpdateApiError(String(code),messages[code]??`La mise à jour a été refusée (${response.status}).`,response.status);
  }
  return data;
}

export type HealthInfo={app:'Ft_Next';status:'ok';version:number;appVersion:string;instanceId:string;canQuit?:boolean};
export async function quitApp():Promise<void>{
  await api('/app/quit',{});
}

export type EditorId='vscode'|'vscodium'|'clion'|'zed'|'sublime'|'gvim'|'nvim'|'vim'|'emacs'|'custom'|'folder';
export type EditorInfo={id:EditorId;label:string;kind:'gui'|'terminal'|'folder'|'custom';available:boolean;reason?:string};
export type EditorsResponse={editors:EditorInfo[];config:{path:string;error:string|null;configured:boolean;example:string};workspaceRoot:string|null;workspaceError:string|null};
export type WorkspaceView={mode:'ide'|'app';since:string|null;dir:string;file:string;fileName:string;exists:boolean;size:number|null;mtimeMs:number|null;differs:boolean;error:string|null};
export type WorkspaceConflict={reason:'modified'|'no-marker'|'other-attempt'|'unreadable';size:number|null;mtimeMs:number|null;detail?:string;options:('keep-file'|'keep-app'|'cancel')[]};
export type WorkspaceResolve='keep-file'|'keep-app';
export type WorkspaceSync={mode:'ide'|'app';code:string;hash:string;changed:boolean;missing?:boolean;busy?:boolean};
export type WorkspaceCleanup={scanned:number;removed:string[];kept:{path:string;reason:string}[]};
/** Un 409 WORKSPACE_CONFLICT lève une erreur portant `data.conflict` (options proposées à l'utilisateur). */
export const workspaceConflict=(error:unknown):WorkspaceConflict|null=>(error as {data?:{code?:string;conflict?:WorkspaceConflict}})?.data?.code==='WORKSPACE_CONFLICT'?(error as {data:{conflict:WorkspaceConflict}}).data.conflict:null;
export const editors=():Promise<EditorsResponse>=>api('/editors');
export const workspaceGet=(attemptId:string):Promise<WorkspaceView>=>api(`/attempts/${encodeURIComponent(attemptId)}/workspace`);
export const workspaceEnable=(attemptId:string,body:{code?:string;resolve?:WorkspaceResolve}={}):Promise<{attempt:any;workspace:WorkspaceView;backup?:string|null;warnings?:string[]}>=>api(`/attempts/${encodeURIComponent(attemptId)}/workspace`,{mode:'ide',...body});
export const workspaceDisable=(attemptId:string,body:{force?:boolean}={}):Promise<{attempt:any;workspace:WorkspaceView}>=>api(`/attempts/${encodeURIComponent(attemptId)}/workspace`,{mode:'app',...body});
export const workspaceSync=(attemptId:string,options?:{updateFlush?:boolean}):Promise<WorkspaceSync>=>api(`/attempts/${encodeURIComponent(attemptId)}/workspace/sync`,{},options);
export const workspaceOpen=(attemptId:string,editor:EditorId):Promise<{opened:true;editor:EditorId}>=>api(`/attempts/${encodeURIComponent(attemptId)}/workspace/open`,{editor});
export const workspaceCleanup=():Promise<WorkspaceCleanup>=>api('/workspaces/cleanup',{});
