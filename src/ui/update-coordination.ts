import {useSyncExternalStore} from 'react';

export const UPDATE_BLOCKED = 'Mise à jour reportée : termine le mode Hard, la simulation ou l’action en cours dans chaque onglet.';
export const UPDATE_UNRESPONSIVE = 'Un onglet ne répond pas. Ferme ou recharge les autres onglets Ft_Next, puis réessaie. Aucun redémarrage effectué.';
export const UPDATE_OTHER_EDITOR = 'Un atelier est ouvert dans un autre onglet. Quitte cet atelier (tentative conservée), puis réessaie pour éviter des brouillons concurrents.';
export interface UpdateParticipant {
  blocked: () => boolean;
  remoteBlocked?: () => boolean;
  flush: () => Promise<void>;
}
type Message =
  | {type:'prepare'|'flush'; owner:string; request:string}
  | {type:'ack'; owner:string; request:string; tab:string; stage:'prepare'|'flush'; error?:string}
  | {type:'release'|'applying'|'reload'; owner:string; request:string};
export interface UpdateTransport {
  id:string;
  register:()=>Promise<void>;
  members:()=>Promise<string[]>;
  exclusive:<T>(work:()=>Promise<T>)=>Promise<T>;
  post:(message:Message)=>void;
  listen:(handler:(message:Message)=>void)=>()=>void;
  updating:()=>Promise<boolean>;
  reload:()=>void;
  close:()=>void;
}

/** Explicit acknowledgements, never heartbeat expiry, determine whether applying is safe. */
export class UpdateCoordinator {
  private participants = new Set<UpdateParticipant>();
  private listeners = new Set<()=>void>();
  private locked = true;
  private request:string|null = null;
  private releasePending:string|null = null;
  private flushing=new Map<string,Promise<void>>();
  private closed=false;
  private restarting=false;
  private receiveAck:((message:Extract<Message,{type:'ack'}>)=>void)|null = null;
  private stop:()=>void;
  private watchdog:ReturnType<typeof setInterval>|undefined;
  readonly ready:Promise<void>;
  constructor(private transport:UpdateTransport, private timeout=10_000) {
    this.stop=transport.listen(message=>{void this.receive(message);});
    this.ready=transport.register().then(()=>this.setLocked(false),error=>{this.setLocked(false);throw error;});
    // A crashed owner releases its browser lock. Never infer this from a missed heartbeat.
    this.watchdog=setInterval(()=>{
      const request=this.request;
      if(request&&!this.receiveAck) void transport.updating().then(updating=>{
        if(this.request!==request)return;
        if(!updating){
          if(this.restarting){transport.reload();return;}
          this.releaseRequest(request);
        }
      }).catch(()=>{});
    },2000);
  }
  subscribe=(listener:()=>void)=>{this.listeners.add(listener);return()=>{this.listeners.delete(listener);};};
  snapshot=()=>this.locked;
  private setLocked(value:boolean){this.locked=value;for(const listener of this.listeners)listener();}
  private releaseRequest(request:string){
    if(this.request!==request)return;
    this.releasePending=request;
    // A timed-out barrier cannot cancel a save that is still writing. Keep this tab inert.
    if(this.flushing.has(request))return;
    this.releasePending=null;this.request=null;this.restarting=false;this.setLocked(false);
  }
  async flushParticipants(){await Promise.allSettled([...this.participants].map(participant=>participant.flush()));}
  add(participant:UpdateParticipant){this.participants.add(participant);return()=>{this.participants.delete(participant);};}
  private async prepare(request:string,remote=false){
    if(this.request&&this.request!==request)throw new Error(UPDATE_UNRESPONSIVE);
    if(this.releasePending===request)throw new Error(UPDATE_UNRESPONSIVE);
    this.request=request;
    this.setLocked(true);
    if(activeActions||[...this.participants].some(p=>p.blocked()))throw new Error(UPDATE_BLOCKED);
    if(remote&&[...this.participants].some(p=>p.remoteBlocked?.()))throw new Error(UPDATE_OTHER_EDITOR);
  }
  private flush(request:string):Promise<void>{
    const existing=this.flushing.get(request);
    if(existing)return existing;
    if(this.request!==request||this.releasePending===request)return Promise.reject(new Error(UPDATE_UNRESPONSIVE));
    const pending=(async()=>{
      if(activeActions||[...this.participants].some(p=>p.blocked()))throw new Error(UPDATE_BLOCKED);
      for(const participant of this.participants)await participant.flush();
      if(activeActions||[...this.participants].some(p=>p.blocked()))throw new Error(UPDATE_BLOCKED);
    })();
    this.flushing.set(request,pending);
    void pending.finally(()=>{
      this.flushing.delete(request);
      if(this.releasePending===request)this.releaseRequest(request);
    }).catch(()=>{});
    return pending;
  }
  private async receive(message:Message){
    if(message.type==='ack'){this.receiveAck?.(message);return;}
    if(message.type==='reload'){
      if(this.request===message.request)this.transport.reload();
      return;
    }
    if(message.type==='applying'){
      if(this.request===message.request)this.restarting=true;
      return;
    }
    if(message.type==='release'){
      this.releaseRequest(message.request);
      return;
    }
    try{
      await this.ready;
      if(this.closed)return;
      if(message.type==='prepare')await this.prepare(message.request,true);
      else await this.flush(message.request);
      if(!this.closed)this.transport.post({type:'ack',owner:message.owner,request:message.request,tab:this.transport.id,stage:message.type});
    }catch(error){
      if(!this.closed)this.transport.post({type:'ack',owner:message.owner,request:message.request,tab:this.transport.id,stage:message.type,error:error instanceof Error?error.message:UPDATE_UNRESPONSIVE});
    }
  }
  async apply<T>(work:()=>Promise<T>,signal?:AbortSignal):Promise<T>{
    await this.ready;
    return this.transport.exclusive(async()=>{
      const request=crypto.randomUUID(),owner=this.transport.id;
      let timer:ReturnType<typeof setTimeout>|undefined;
      let abort:()=>void=()=>{};
      try{
        const members=new Set(await this.transport.members());
        members.add(owner);
        const round=async(stage:'prepare'|'flush',local:()=>Promise<void>)=>{
          await new Promise<void>((resolve,reject)=>{
            const acked=new Set<string>();
            abort=()=>reject(new Error('Mise à jour interrompue. Aucun nouvel envoi autorisé.'));
            if(signal?.aborted){abort();return;}
            signal?.addEventListener('abort',abort,{once:true});
            timer=setTimeout(()=>reject(new Error(UPDATE_UNRESPONSIVE)),this.timeout);
            this.receiveAck=message=>{
              if(message.owner!==owner||message.request!==request||message.stage!==stage||!members.has(message.tab))return;
              if(message.error){reject(new Error(message.error));return;}
              acked.add(message.tab);
              if(acked.size===members.size)resolve();
            };
            this.transport.post({type:stage,owner,request});
            void local().then(()=>{
              this.receiveAck?.({type:'ack',owner,request,tab:owner,stage});
            },reject);
          });
          if(timer)clearTimeout(timer);
          signal?.removeEventListener('abort',abort);
        };
        // First lock and validate *every* tab; only then flush any editor.
        await round('prepare',()=>this.prepare(request));
        await round('flush',()=>this.flush(request));
        if(signal?.aborted)throw new Error('Mise à jour interrompue.');
        // The exclusive registration gate prevents a new unacknowledged tab entering here.
        this.transport.post({type:'applying',owner,request});
        return await work();
      }finally{
        if(timer)clearTimeout(timer);
        signal?.removeEventListener('abort',abort);
        this.receiveAck=null;
        if(!this.closed)this.transport.post({type:'release',owner,request});
        this.releaseRequest(request);
      }
    });
  }
  reload(){
    if(this.request)this.transport.post({type:'reload',owner:this.transport.id,request:this.request});
    this.transport.reload();
  }
  close(){
    if(this.closed)return;
    this.closed=true;
    if(this.watchdog)clearInterval(this.watchdog);
    this.stop();this.listeners.clear();this.transport.close();
  }
}

const gate='ft-next:update-gate',presence='ft-next:update-tab:';
export function browserUpdateTransport():UpdateTransport{
  if(!navigator.locks||!globalThis.BroadcastChannel)throw new Error('Ce navigateur ne permet pas de coordonner les onglets. Utilise la mise à jour manuelle.');
  const id=crypto.randomUUID(),channel=new BroadcastChannel('ft-next:updates');
  let release:()=>void=()=>{},closed=false;
  const held=new Promise<void>(resolve=>{release=resolve;});
  return {
    id,
    async register(){
      const registerPresence=async()=>{
        await new Promise<void>((resolve,reject)=>{
          void navigator.locks.request(presence+id,async()=>{
            try{if(closed){reject(new Error('Onglet fermé.'));return;}localStorage.setItem(presence+id,'registered');resolve();await held;}
            catch(error){reject(error);}
          }).catch(reject);
        });
      };
      let registered=false;
      await navigator.locks.request(gate,{mode:'shared',ifAvailable:true},async lock=>{
        if(!lock)return;
        await registerPresence();registered=true;
      });
      if(!registered)await navigator.locks.request(gate,{mode:'shared'},async()=>{
        // This tab loaded old code during an update and was never part of its ACK set.
        // Reload before enabling any actions, even if the update eventually failed.
        if(!closed){window.location.reload();await held;}
      });
    },
    async members(){
      const held=(await navigator.locks.query()).held??[];
      const live=new Set(held.map(lock=>lock.name));
      for(let i=localStorage.length-1;i>=0;i--){
        const key=localStorage.key(i);
        if(!key?.startsWith(presence))continue;
        if(!live.has(key))localStorage.removeItem(key); // Browser lock proves the old tab is gone.
      }
      // Include live presence locks even if localStorage was cleared in another tab.
      return [...live].filter((name):name is string=>typeof name==='string'&&name.startsWith(presence)).map(name=>name.slice(presence.length));
    },
    exclusive:async work=>await navigator.locks.request(gate,{ifAvailable:true},lock=>{
      if(!lock)throw new Error('Une mise à jour est déjà en cours dans un autre onglet.');
      return work();
    }),
    post:message=>{if(!closed)channel.postMessage(message);},
    listen(handler){
      const listener=(event:MessageEvent<Message>)=>{
        if(event.data&&['prepare','flush','ack','release','applying','reload'].includes(event.data.type))handler(event.data);
      };
      channel.addEventListener('message',listener);
      return()=>channel.removeEventListener('message',listener);
    },
    async updating(){return ((await navigator.locks.query()).held??[]).some(lock=>lock.name===gate&&lock.mode==='exclusive');},
    reload:()=>window.location.reload(),
    close(){closed=true;try{localStorage.removeItem(presence+id);}catch{}finally{release();channel.close();}},
  };
}

let coordinator:UpdateCoordinator|undefined;
let unavailable='';
let activeActions=0;
export function trackUpdateAction(){activeActions++;return()=>{activeActions--;};}
export function getUpdateCoordinator(){
  if(!coordinator&&!unavailable){
    try{coordinator=new UpdateCoordinator(browserUpdateTransport());void coordinator.ready.catch(()=>{unavailable='Coordination des onglets indisponible. Ferme les autres onglets et utilise la mise à jour manuelle.';});}
    catch(error){unavailable=error instanceof Error?error.message:'Coordination indisponible.';}
  }
  return coordinator;
}
export async function flushLocalDrafts(){await coordinator?.flushParticipants();}
export function updateCoordinationError(){return unavailable;}
export function updateLocked(){return coordinator?.snapshot()??false;}
export function useUpdateLocked(){
  const instance=getUpdateCoordinator();
  return useSyncExternalStore(instance?.subscribe??(()=>()=>{}),instance?.snapshot??(()=>false));
}
export function registerUpdateParticipant(participant:UpdateParticipant){
  return getUpdateCoordinator()?.add(participant)??(()=>{});
}
