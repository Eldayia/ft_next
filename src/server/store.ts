import {transaction,learnerState,learnerStateIn,learnerStateRows,type Writer} from './db-local.js';
import {seed,refresh,ensureSkillState} from '../core/engine.js';
import {reconcileClocks} from '../core/sessions.js';
import type {Attempt,LearnerState} from '../core/types.js';
const saveState=(db:Writer,userId:string,state:LearnerState)=>db.run('INSERT INTO learner_state(user_id,data,updated_at) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET data=excluded.data,version=learner_state.version+1,updated_at=excluded.updated_at',userId,JSON.stringify(state),Date.now());
// Une seule écriture à la fois (file de db-local) sous BEGIN IMMEDIATE ; `fn` peut attendre (disque, compilation) en gardant sa transaction.
export async function mutate<T>(userId:string,fn:(state:LearnerState)=>T|Promise<T>):Promise<T>{
  return transaction(async db=>{
    const stored=learnerStateIn(db,userId);
    const state=(stored===null?seed():stored) as LearnerState;
    ensureSkillState(state);reconcileClocks(state);
    const result=await fn(state);
    saveState(db,userId,state);
    return result;
  });
}
export async function readState(userId:string){return mutate(userId,s=>{refresh(s);return s;});}
// Lectures seules (connexion de lecture, aucune écriture ni réconciliation d'horloge) : données déjà validées.
export async function peekAttempt(userId:string,attemptId:string):Promise<Attempt|undefined>{
  const state=learnerState(userId) as LearnerState|null;
  return (state?.attempts as Attempt[]|undefined)?.find(a=>a.id===attemptId);
}
export async function finishedAttemptKeys():Promise<Set<string>>{
  const keys=new Set<string>();
  for(const {userId,data} of learnerStateRows()){
    const attempts=(data as {attempts?:unknown}|null)?.attempts;
    if(!Array.isArray(attempts))continue;
    for(const a of attempts as Array<Partial<Attempt>|null>)if(a?.status==='finished'&&typeof a.id==='string')keys.add(`${userId}/${a.id}`);
  }
  return keys;
}
