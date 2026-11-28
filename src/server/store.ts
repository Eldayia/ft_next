import {pool} from './db.js';
import {seed,refresh,ensureSkillState} from '../core/engine.js';
import {reconcileClocks} from '../core/sessions.js';
import type {LearnerState} from '../core/types.js';
export async function mutate<T>(userId:string,fn:(state:LearnerState)=>T|Promise<T>):Promise<T>{
 const db=await pool.connect();try{await db.query('BEGIN');await db.query('SELECT pg_advisory_xact_lock(hashtext($1))',[userId]);const r=await db.query('SELECT data FROM learner_state WHERE user_id=$1 FOR UPDATE',[userId]);const state:LearnerState=r.rows[0]?.data??seed();ensureSkillState(state);reconcileClocks(state);const result=await fn(state);await db.query('INSERT INTO learner_state(user_id,data) VALUES($1,$2) ON CONFLICT(user_id) DO UPDATE SET data=excluded.data,version=learner_state.version+1,updated_at=now()',[userId,JSON.stringify(state)]);await db.query('COMMIT');return result;}catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}
}
export async function readState(userId:string){return mutate(userId,s=>{refresh(s);return s;});}
