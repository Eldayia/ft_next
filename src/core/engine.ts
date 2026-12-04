import {randomUUID} from 'node:crypto';
import {skills} from '../../content/skills.js';
import {exercises,exerciseById} from '../../content/exercises.js';
import {lessonForSkills} from '../../content/lessons.js';
import type {LearnerState,Mastery,Exercise,Mode,Attempt,ErrorType,Lesson} from './types.js';
export const iso=(n=Date.now())=>new Date(n).toISOString();
function initialMastery(s:(typeof skills)[number]):Mastery{return {skillId:s.id,masteryProbability:s.fragile?.3:s.seen?.45:.15,uncertainty:.85,retention:.3,transfer:.15,robustness:.1,automation:.1,lastPracticedAt:null,attemptCount:0,successCount:0,recentFailures:0,successfulDays:[]};}
export function ensureSkillState(state:LearnerState){for(const skill of skills){state.mastery[skill.id]??=initialMastery(skill);state.memory[skill.id]??={skillId:skill.id,reviewDueAt:null,stability:0,lastSuccessfulRecall:null};}return state;}
export function seed(now=Date.now()):LearnerState{
 const state:LearnerState={schemaVersion:1,profile:{name:'Utilisateur',goal:0,examHistory:[],targetDate:null},mastery:{},memory:{},attempts:[],evidence:[],mistakes:[],sessions:[],events:[],lessonsViewed:{},recommendation:null};
 ensureSkillState(state);event(state,'profile_initialized',{note:'Profil local initialisé sans historique préchargé.'},now);refresh(state,now);return state;
}
export function event(s:LearnerState,type:string,data:Record<string,unknown>,now=Date.now()){s.events.push({id:randomUUID(),at:iso(now),type,data});}
export function color(m:Mastery){if(m.recentFailures>0||(m.attemptCount>0&&m.masteryProbability<.45))return 'red';if(m.masteryProbability>=.7&&m.uncertainty<=.4&&m.retention>=.6&&m.robustness>=.5&&m.transfer>=.4&&m.successfulDays.length>=1)return 'green';return 'gray';}
// L'accès ne dépend que de la disponibilité : un prérequis non maîtrisé n'exclut
// jamais un exercice des candidats, il abaisse sa priorité d'un point chacun (malus dans priority()).
export function unlocked(_s:LearnerState,e:Exercise){return e.available;}
export function missingPrerequisites(s:LearnerState,e:Exercise){return e.prerequisites.filter(id=>{const m=s.mastery[id];return !m||m.masteryProbability<.4||m.recentFailures>=2;});}
function recommendable(_s:LearnerState,e:Exercise){return e.available;}
export function hardEligible(s:LearnerState,e:Exercise){return unlocked(s,e)&&e.skills.every(id=>{const m=s.mastery[id];return m.successCount>=2&&m.masteryProbability>=.65&&m.recentFailures===0;})&&e.prerequisites.every(id=>s.mastery[id].masteryProbability>=.6);}
// Compétence la plus faible de l'exercice : probabilité de maîtrise minimale,
// à égalité la première déclarée dans e.skills.
export function weakestSkill(s:LearnerState,e:Exercise){return e.skills.reduce((a,id)=>s.mastery[id].masteryProbability<s.mastery[a].masteryProbability?id:a,e.skills[0]);}
// Le mode suit cette compétence la plus faible, pas seulement la principale :
// hardEligible exige déjà TOUTES les compétences pour le Hard, une seule
// compétence jamais réussie suffit donc à rester en mode libre.
export function recommendedMode(s:LearnerState,e:Exercise):Mode{return hardEligible(s,e)?'timed_hard':s.mastery[weakestSkill(s,e)].successCount>0?'timed_normal':'free';}
export function isDue(s:LearnerState,e:Exercise,now=Date.now()){return e.skills.some(id=>{const due=s.memory[id].reviewDueAt;return due&&Date.parse(due)<=now;});}
export function isWeak(s:LearnerState,e:Exercise){return e.skills.some(id=>{const m=s.mastery[id];return m.recentFailures>0||(m.attemptCount>0&&m.masteryProbability<.6)||skills.find(x=>x.id===id)?.fragile&&m.successCount<2;});}
// 0 sans date d'examen ou une fois passée, puis de 0 à 1 sur les 30 derniers jours.
export function examUrgency(s:LearnerState,now=Date.now()){
 const date=s.profile.targetDate;if(!date)return 0;const days=(Date.parse(date+'T23:59:59')-now)/86400_000;
 return days<0?0:Math.max(0,Math.min(1,1-days/30));
}
export function priority(s:LearnerState,e:Exercise,now=Date.now()){
 const ms=e.skills.map(id=>s.mastery[id]);const avg=(key:keyof Mastery)=>ms.reduce((n,m)=>n+Number(m[key]),0)/ms.length;
 const recent=s.attempts.filter(a=>a.exerciseId===e.id&&a.finishedAt&&now-Date.parse(a.finishedAt)<3600_000).length;
 const mistakes=s.mistakes.filter(m=>e.skills.includes(m.skillId)&&now-Date.parse(m.lastSeenAt)<7*86400_000).reduce((n,m)=>n+Math.min(m.count,3),0);
 return (1-avg('masteryProbability'))*2+avg('uncertainty')+e.examRelevance+(isDue(s,e,now)?2:0)+(isWeak(s,e)?1.5:0)+Math.min(mistakes*.2,1)+(1-avg('transfer'))*.3-recent*.9-missingPrerequisites(s,e).length+examUrgency(s,now)*(e.examRelevance+(isDue(s,e,now)?1:0));
}
export function candidates(s:LearnerState,now=Date.now()){return exercises.filter(e=>recommendable(s,e)).map(e=>({exercise:e,priority:priority(s,e,now)})).sort((a,b)=>b.priority-a.priority||a.exercise.difficulty-b.exercise.difficulty);}
// Exercices praticables d'une leçon : liste explicite exerciseIds si elle
// existe (exerciseId canonique en tête, garanti par le builder), sinon
// dérivation déterministe depuis les compétences — exercices disponibles dont
// une compétence figure dans skillIds, l'exercice canonique d'abord, puis
// ceux dont la compétence principale est couverte, enfin difficulté
// croissante puis identifiant pour un ordre total stable.
export function lessonExerciseIds(l:Lesson):string[]{
  if(l.exerciseIds?.length)return [...l.exerciseIds];
  const covered=new Set(l.skillIds),rank=(e:Exercise)=>(e.id===l.exerciseId?0:2)+(covered.has(e.skills[0])?0:1);
  return exercises.filter(e=>e.available&&e.skills.some(id=>covered.has(id))).sort((a,b)=>rank(a)-rank(b)||a.difficulty-b.difficulty||a.id.localeCompare(b.id)).map(e=>e.id);
}
export function recommend(s:LearnerState,now=Date.now()){
 const e=candidates(s,now)[0]?.exercise;if(!e)throw new Error('Aucun exercice de calibration disponible.');
 const repeated=s.mistakes.some(m=>e.skills.includes(m.skillId)&&m.count>=3);const due=isDue(s,e,now),weak=isWeak(s,e),examSoon=examUrgency(s,now)>=.5;
 // Le mode et le texte suivent la compétence la plus faible de l'exercice :
 // c'est elle qui décide si l'entraînement doit rester libre ou non.
 const m=s.mastery[weakestSkill(s,e)];
 const mode=recommendedMode(s,e);
 const reasonText=repeated?'Une même erreur revient. Un rappel court, puis une nouvelle tentative, aideront à la corriger.':due?'Cette notion arrive à échéance : la retrouver sans aide vérifiera ce qui reste en mémoire.':weak?'Cette mécanique est fragile dans ton historique. Vérifions-la seule avant de la combiner sous pression.':examSoon?'Ton examen approche : on privilégie les notions les plus utiles le jour J.':m.attemptCount===0?'Tu as déjà rencontré cette notion, mais il manque une preuve pratique pour situer ton niveau.':mode==='timed_hard'?'Les réussites sans erreur permettent maintenant de vérifier cette mécanique sous une contrainte plus courte.':'Une nouvelle tentative chronométrée vérifiera si cette mécanique devient plus fluide.';
 // Quel que soit le facteur décidé, la recommandation porte la leçon qui
 // couvre les compétences de l'exercice dès qu'elle existe.
 return {exerciseId:e.id,mode,mainFactor:repeated?'repeated_mistake':due?'review_due':weak?'fragile':examSoon?'exam_soon':'calibration',skills:e.skills,reasonText,lessonId:lessonForSkills(e.skills)?.id,priority:priority(s,e,now),generatedAt:iso(now)};
}
export function refresh(s:LearnerState,now=Date.now()){s.recommendation=recommend(s,now);}
export function choose(s:LearnerState,kind:string,random=Math.random){
 const cs=candidates(s);if(kind==='classic')return [...cs].sort((a,b)=>a.exercise.difficulty-b.exercise.difficulty||s.mastery[a.exercise.skills[0]].successCount-s.mastery[b.exercise.skills[0]].successCount||b.priority-a.priority)[0].exercise;
 if(kind==='random'){const total=cs.reduce((n,c)=>n+Math.max(.2,c.priority),0);let pick=random()*total;for(const c of cs){pick-=Math.max(.2,c.priority);if(pick<=0)return c.exercise;}}
 return cs[0].exercise;
}
export function startAttempt(s:LearnerState,e:Exercise,mode:Mode,sessionId:string|null=null,now=Date.now()){
  if(!e.available)throw new Error('Exercice prévu, pas encore disponible.');
 const a:Attempt={id:randomUUID(),exerciseId:e.id,exerciseVersion:e.version,mode,startedAt:iso(now),finishedAt:null,durationSeconds:0,timeTargetSeconds:mode==='free'?null:mode==='timed_hard'?e.hardTimeTarget:mode==='simulation'?null:e.normalTimeTarget,withinTargetTime:null,timerExpired:false,code:e.starter,helpLevel:0,firstHelpAt:null,runs:[],correct:null,status:'active',sessionId,applied:false};s.attempts.push(a);event(s,'attempt_started',{attemptId:a.id,exerciseId:e.id,mode},now);return a;
}
export function classify(compile:string,code:number,actual:string,expected:string,hidden=false,expectedCode=0):ErrorType|null{
 if(compile)return /conflicting types|conflicting type|prototype/i.test(compile)?'prototype_error':'compile_error';if(code===124||code===137)return 'timeout';if(code===139)return 'segfault';if(code!==expectedCode)return 'runtime_error';if(actual===expected)return null;if(actual.trim()===expected.trim())return 'formatting_error';return hidden?'edge_case':'wrong_output';
}
export function finishAttempt(s:LearnerState,a:Attempt,now=Date.now(),defer=false){
 if(a.status==='finished')return a;if(a.running)throw new Error('Attends la fin de la compilation.');
 const last=a.runs.at(-1);a.status='finished';a.finishedAt=iso(now);a.durationSeconds=Math.max(0,Math.floor((now-Date.parse(a.startedAt))/1000));a.timerExpired=a.timeTargetSeconds!==null&&a.durationSeconds>a.timeTargetSeconds;a.withinTargetTime=a.timeTargetSeconds===null?null:!a.timerExpired;a.correct=a.abandoned?false:last?.correct??false;
 event(s,'attempt_finished',{attemptId:a.id,correct:a.correct,durationSeconds:a.durationSeconds},now);if(!defer)applyEvidence(s,a,now);return a;
}
export function applyEvidence(s:LearnerState,a:Attempt,now=Date.now()){
 if(a.applied||a.status!=='finished')return;a.applied=true;
 const e=exerciseById(a.exerciseId);const correct=!!a.correct;const assisted=a.helpLevel>0;const strength=Math.max(.1,1-a.helpLevel*.16);const day=iso(now).slice(0,10);
 for(const id of e.skills){const m=s.mastery[id],memory=s.memory[id];const previous=m.lastPracticedAt;const delayed=!!memory.lastSuccessfulRecall&&now-Date.parse(memory.lastSuccessfulRecall)>=86400_000;
 const p=m.masteryProbability;const posterior=correct?(p*.85)/(p*.85+(1-p)*.2):(p*.15)/(p*.15+(1-p)*.8);
 m.masteryProbability=Math.max(.05,Math.min(.98,p+(posterior-p)*(correct?strength:.6)));m.uncertainty=Math.max(.08,m.uncertainty-(correct?.14*strength:.08));m.attemptCount++;m.lastPracticedAt=iso(now);
 if(correct){m.successCount++;m.recentFailures=0;if(!assisted&&!m.successfulDays.includes(day))m.successfulDays.push(day);m.retention=Math.min(1,m.retention+(delayed&&!assisted?.3:.04)*strength);if(e.id==='fizzbuzz'||s.attempts.some(other=>other.id!==a.id&&other.exerciseId!==a.exerciseId&&other.correct&&exerciseById(other.exerciseId).skills.includes(id)))m.transfer=Math.min(1,m.transfer+.25*strength);if(!assisted&&a.withinTargetTime===true)m.automation=Math.min(1,m.automation+.22);if(!assisted&&((a.mode==='timed_hard'&&a.withinTargetTime)||a.mode==='simulation'))m.robustness=Math.min(1,m.robustness+.28);memory.stability=delayed&&!assisted?Math.max(2,memory.stability*2):Math.max(1,memory.stability);memory.lastSuccessfulRecall=iso(now);memory.reviewDueAt=iso(now+(assisted?.25:memory.stability)*86400_000);
 }else{m.recentFailures++;m.retention=Math.max(.1,m.retention-.1);if(a.mode==='simulation'||a.mode==='timed_hard')m.robustness=Math.max(.05,m.robustness-.15);memory.stability=.25;memory.reviewDueAt=iso(now+6*3600_000);}
 s.evidence.push({id:randomUUID(),attemptId:a.id,skillId:id,at:iso(now),correct,strength,mode:a.mode,delayedRecall:delayed,withinTargetTime:a.withinTargetTime});
 const categories=new Set(a.runs.filter(r=>r.category).map(r=>r.category!));if(!a.runs.length)categories.add(a.mode==='timed_hard'||a.mode==='simulation'?'timeout':'test_failure');
 for(const type of categories){const pattern=s.mistakes.find(x=>x.skillId===id&&x.type===type);if(pattern){pattern.count++;pattern.lastSeenAt=iso(now);if(!pattern.contexts.includes(e.id))pattern.contexts.push(e.id);}else s.mistakes.push({type,skillId:id,count:1,firstSeenAt:iso(now),lastSeenAt:iso(now),contexts:[e.id]});}
 }
 event(s,'evidence_applied',{attemptId:a.id,correct,strength},now);refresh(s,now);
}
export function progress(s:LearnerState){const all=Object.values(s.mastery);const avg=(k:'masteryProbability'|'retention'|'transfer'|'robustness'|'uncertainty')=>all.reduce((n,m)=>n+m[k],0)/all.length;return {solid:all.filter(m=>color(m)==='green').length,fragile:all.filter(m=>color(m)==='red').length,untested:all.filter(m=>m.attemptCount===0).length,total:all.length,mastery:avg('masteryProbability'),retention:avg('retention'),transfer:avg('transfer'),robustness:avg('robustness'),uncertainty:avg('uncertainty'),readiness:all.reduce((n,m)=>n+(m.attemptCount?Math.min(m.masteryProbability,m.retention,m.robustness):0)*skills.find(x=>x.id===m.skillId)!.importance,0)/skills.reduce((n,x)=>n+x.importance,0)};}
