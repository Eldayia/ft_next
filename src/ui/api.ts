import {trackUpdateAction,updateLocked} from './update-coordination';

export async function api(path:string,body?:unknown,options?:{updateFlush?:boolean}){
  if(body!==undefined&&updateLocked()&&!options?.updateFlush)throw new Error('Mise à jour en cours : les actions sont temporairement verrouillées.');
  // Drafts are awaited by the editor's flush; other mutations must finish before the barrier.
  const done=body!==undefined&&!options?.updateFlush&&!/^\/attempts\/[^/]+\/draft$/.test(path)?trackUpdateAction():()=>{};
  try{
  let r:Response;
  try{
    r=await fetch('/api'+path,{method:body===undefined?'GET':'POST',headers:body===undefined?{}:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
  }catch{
    throw new Error('Next est momentanément injoignable. Vérifie que le service fonctionne puis réessaie.');
  }
  let data:any;
  try{data=await r.json();}
  catch{
    throw new Error(r.ok?'Réponse invalide du service Next.':`Le service Next a répondu avec une erreur (${r.status}).`);
  }
  if(!r.ok)throw new Error(data.error??`Le service Next a répondu avec une erreur (${r.status}).`);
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
