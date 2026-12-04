import {randomUUID} from 'node:crypto';
import type {LearnerState,LearningSession,PressureFailure} from './types.js';
import {candidates,iso,event,startAttempt,finishAttempt,applyEvidence,refresh} from './engine.js';
import {exercises,exerciseById} from '../../content/exercises.js';
import {lessonForSkills} from '../../content/lessons.js';
import {examProfile,profileById,findProfile,isCurrentAt,DEFAULT_PROFILE_ID} from '../../content/exam-profiles.js';
// Un exercice par niveau, tiré au hasard, en évitant les sujets des deux dernières simulations du même profil.
export function pickSimulation(s:LearnerState,random=Math.random,profileId=DEFAULT_PROFILE_ID){
 const profile=profileById(profileId);
 const recent=new Set(s.sessions.filter(x=>x.kind==='simulation'&&(x.profileId??DEFAULT_PROFILE_ID)===profile.id).slice(-2).flatMap(x=>x.exerciseIds));
 return profile.levels.map(level=>{const pool=profile.track?exercises.filter(e=>isCurrentAt(e,profile.track!,level)):exercises.filter(e=>e.available&&e.difficulty===level&&!e.exam?.some(p=>p.track==='rank03'||p.track==='rank04'));if(!pool.length)throw new Error('Aucun sujet disponible pour le niveau '+level+'.');const fresh=pool.filter(e=>!recent.has(e.id));const from=fresh.length?fresh:pool;return from[Math.floor(random()*from.length)].id;});
}
// Les niveaux et les points sont lus dans la session (figés au démarrage), puis dans le profil s'il existe encore,
// enfin par position : un profil renommé ou retiré ne doit jamais bloquer la clôture d'une session.
export function simulationScore(session:LearningSession,attempts:{exerciseId:string;correct:boolean|null}[]){
 const profile=findProfile(session.profileId);
 const levels=session.levels??profile?.levels,table=session.levelPoints??profile?.levelPoints;
 const points=(id:string)=>{const i=session.exerciseIds.indexOf(id);if(i<0)return 0;const level=levels?.[i]??i+1;return table?.[level]??10*(i+1);};
 const total=session.exerciseIds.reduce((n,id)=>n+points(id),0);
 return total?Math.round(attempts.filter(a=>a.correct).reduce((n,a)=>n+points(a.exerciseId),0)/total*100):0;
}
// Sprint : environ 20 minutes de temps Normal, entre 3 et 6 exercices, choisis
// dans l'ordre de priorité parmi les dix meilleurs candidats accessibles.
export const SPRINT_BUDGET_SECONDS=1200;
export function pickSprint(s:LearnerState,now=Date.now()){
 const pool=candidates(s,now).filter(x=>x.exercise.skills.every(id=>s.mastery[id].attemptCount>0||s.mastery[id].masteryProbability>=.3)).slice(0,10).map(x=>x.exercise);
 const picked:string[]=[];let total=0;
 for(const e of pool){if(picked.length>=6)break;if(picked.length<3||total+e.normalTimeTarget<=SPRINT_BUDGET_SECONDS){picked.push(e.id);total+=e.normalTimeTarget;}}
 return picked;
}
export function startSession(s:LearnerState,kind:'sprint'|'simulation',now=Date.now(),random=Math.random,profileId=DEFAULT_PROFILE_ID){
 if(s.sessions.some(x=>!x.finishedAt)||s.attempts.some(a=>a.status==='active'))throw new Error('Termine d’abord la tentative ou la session en cours.');
 const profile=kind==='simulation'?profileById(profileId):examProfile;
 const exerciseIds=kind==='simulation'?pickSimulation(s,random,profile.id):pickSprint(s,now);
 if(kind==='sprint'&&exerciseIds.length<3)throw new Error('Il manque des bases accessibles pour lancer ce Sprint.');
 const session:LearningSession={id:randomUUID(),kind,profileVersion:kind==='simulation'?profile.version:1,...(kind==='simulation'&&profile.id!==DEFAULT_PROFILE_ID?{profileId:profile.id}:{}),...(kind==='simulation'?{levels:[...profile.levels],levelPoints:{...profile.levelPoints}}:{}),exerciseIds,attemptIds:[],startedAt:iso(now),finishedAt:null,timeTargetSeconds:kind==='simulation'?profile.durationSeconds:exerciseIds.reduce((n,id)=>n+exerciseById(id).normalTimeTarget,0),score:null};
 s.sessions.push(session);event(s,'session_started',{sessionId:session.id,kind,profileVersion:session.profileVersion,...(session.profileId?{profileId:session.profileId}:{})},now);nextSessionAttempt(s,session,now);return session;
}
export function nextSessionAttempt(s:LearnerState,session:LearningSession,now=Date.now()){
 if(session.finishedAt)throw new Error('Session terminée.');const active=s.attempts.find(a=>a.sessionId===session.id&&a.status==='active');if(active)return active;
 const index=session.attemptIds.length;if(index>=session.exerciseIds.length){finishSession(s,session,now);return null;}
 const e=exerciseById(session.exerciseIds[index]);const a=startAttempt(s,e,session.kind==='simulation'?'simulation':'timed_normal',session.id,now);session.attemptIds.push(a.id);return a;
}
export function finishSession(s:LearnerState,session:LearningSession,now=Date.now()){
 if(session.finishedAt)return session;
 for(const id of session.attemptIds){const a=s.attempts.find(x=>x.id===id)!;if(a.running)throw new Error('Une compilation est encore en cours.');if(a.status==='active')finishAttempt(s,a,now,session.kind==='simulation');}
 session.finishedAt=iso(now);const attempts=s.attempts.filter(a=>a.sessionId===session.id);
 if(session.kind==='simulation'){for(const a of attempts)applyEvidence(s,a,now);session.score=simulationScore(session,attempts);}
 else session.score=null;
 event(s,'session_finished',{sessionId:session.id,kind:session.kind,score:session.score},now);refresh(s,now);return session;
}
export function reconcileClocks(s:LearnerState,now=Date.now()){
 for(const a of s.attempts){if(a.status!=='active')continue;a.durationSeconds=Math.max(0,Math.floor((now-Date.parse(a.startedAt))/1000));if(a.timeTargetSeconds!==null){a.timerExpired=a.durationSeconds>a.timeTargetSeconds;a.withinTargetTime=!a.timerExpired;if(a.mode==='timed_hard'&&a.timerExpired&&!a.running)finishAttempt(s,a,Math.max(Date.parse(a.startedAt)+a.timeTargetSeconds*1000,now));}}
 for(const session of s.sessions){if(session.kind==='simulation'&&!session.finishedAt&&now>=Date.parse(session.startedAt)+session.timeTargetSeconds*1000&&!s.attempts.some(a=>a.sessionId===session.id&&a.running)){finishSession(s,session,now);}}
}
// Erreurs de cette session déjà rencontrées auparavant sur la même compétence :
// une par type, la plus fréquente d'abord, avec la leçon qui l'explique.
export function recurringMistakes(s:LearnerState,session:LearningSession){
 const seen=new Set(s.attempts.filter(a=>a.sessionId===session.id).flatMap(a=>a.runs.flatMap(r=>r.category?exerciseById(a.exerciseId).skills.map(k=>k+'|'+r.category):[])));
 const byType=new Map<string,{type:string;skillId:string;count:number;lessonId:string|null}>();
 for(const m of s.mistakes){if(m.count<2||!seen.has(m.skillId+'|'+m.type))continue;const best=byType.get(m.type);if(!best||m.count>best.count)byType.set(m.type,{type:m.type,skillId:m.skillId,count:m.count,lessonId:lessonForSkills([m.skillId])?.id??null});}
 return [...byType.values()].sort((a,b)=>b.count-a.count).slice(0,3);
}
// Bilan d'une session terminée. pressureFailures reste la liste plate
// d'identifiants de compétences attendue par l'interface actuelle ;
// pressureFailureLessons ajoute le lien {skillId, lessonId} — une entrée par
// compétence en échec sous pression, dédupliquée dans l'ordre de première
// apparition, lessonId null si aucune leçon ne couvre la compétence.
export function postMortem(s:LearnerState,session:LearningSession){
 const attempts=s.attempts.filter(a=>a.sessionId===session.id);
 const failedSkills=session.kind==='simulation'?attempts.filter(a=>!a.correct).flatMap(a=>exerciseById(a.exerciseId).skills):[];
 const pressureFailureLessons:PressureFailure[]=[...new Map(failedSkills.map((id):[string,PressureFailure]=>[id,{skillId:id,lessonId:lessonForSkills([id])?.id??null}])).values()];
 return {session,recurring:recurringMistakes(s,session),attempts:attempts.map(a=>({attemptId:a.id,exerciseId:a.exerciseId,correct:a.correct,durationSeconds:a.durationSeconds,withinTargetTime:a.withinTargetTime,helpLevel:a.helpLevel,errors:[...new Set(a.runs.filter(r=>r.category).map(r=>r.category))]})),unattempted:session.exerciseIds.filter(id=>!attempts.some(a=>a.exerciseId===id)),automated:attempts.filter(a=>a.correct&&a.withinTargetTime&&a.helpLevel===0).length,toConsolidate:attempts.filter(a=>!a.correct||a.withinTargetTime===false||a.helpLevel>0).length,pressureFailures:failedSkills,pressureFailureLessons,recommendation:s.recommendation};
}
