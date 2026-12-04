import {test} from 'node:test';import assert from 'node:assert/strict';
import {seed,startAttempt,finishAttempt} from '../src/core/engine.js';import {examProfile,examProfiles} from '../content/exam-profiles.js';
import {startSession,finishSession,nextSessionAttempt,reconcileClocks,postMortem,pickSimulation,simulationScore,pickSprint,SPRINT_BUDGET_SECONDS,recurringMistakes} from '../src/core/sessions.js';import {exerciseById} from '../content/exercises.js';
import {lessonForSkills} from '../content/lessons.js';
test('Sprint partagé : 3 à 6 exercices, preuves immédiates, bilan réel',()=>{const s=seed(),session=startSession(s,'sprint');assert.ok(session.exerciseIds.length>=3&&session.exerciseIds.length<=6);const a=s.attempts[0];a.runs.push({id:'r',at:a.startedAt,correct:true,category:null,compileOutput:'',cases:[]});finishAttempt(s,a);assert.ok(s.evidence.length);assert.equal(nextSessionAttempt(s,session)?.exerciseId,session.exerciseIds[1]);finishSession(s,session);assert.equal(postMortem(s,session).attempts.length,2);});
test('simulation : aucune preuve pendant le chrono, réinjection exactement une fois',()=>{const s=seed(),session=startSession(s,'simulation'),a=s.attempts[0];a.runs.push({id:'r',at:a.startedAt,correct:true,category:null,compileOutput:'',cases:[]});finishAttempt(s,a,Date.now(),true);assert.equal(s.evidence.length,0);finishSession(s,session);assert.equal(session.exerciseIds.length,5);assert.equal(session.score,10);assert.ok(s.evidence.length);const count=s.evidence.length;finishSession(s,session);assert.equal(s.evidence.length,count);});
test('horloges sans pause : Normal continue, Hard termine, simulation expire',()=>{const t=Date.now(),s=seed(t);const a=startAttempt(s,exerciseById('ft_strlen'),'timed_normal',null,t);reconcileClocks(s,t+400000);assert.equal(a.status,'active');assert.equal(a.timerExpired,true);finishAttempt(s,a,t+400000);for(const m of Object.values(s.mastery)){m.successCount=3;m.masteryProbability=.9;m.recentFailures=0;}const hard=startAttempt(s,exerciseById('ft_strlen'),'timed_hard',null,t+500000);reconcileClocks(s,t+900000);assert.equal(hard.status,'finished');assert.equal(hard.withinTargetTime,false);const sim=startSession(s,'simulation',t+1000000);reconcileClocks(s,t+1000000+10800000);assert.ok(sim.finishedAt);assert.equal(sim.score,0);});
test('simulation : un exercice par niveau, sujets récents évités, points progressifs',()=>{
  const s=seed(),first=startSession(s,'simulation',Date.now(),()=>0);
  assert.deepEqual(first.exerciseIds.map(id=>exerciseById(id).difficulty),[1,2,3,4,5]);
  finishSession(s,first);
  const second=pickSimulation(s,()=>0);
  assert.ok(second.every(id=>!first.exerciseIds.includes(id)));
  const [l1,l2,l3,l4,l5]=first.exerciseIds;
  assert.equal(simulationScore(first,[{exerciseId:l1,correct:true},{exerciseId:l2,correct:true},{exerciseId:l3,correct:false},{exerciseId:l4,correct:null},{exerciseId:l5,correct:true}]),55);
});
test('Sprint : budget d’environ vingt minutes, entre 3 et 6 exercices',()=>{
  const s=seed(),ids=pickSprint(s);
  assert.ok(ids.length>=3&&ids.length<=6,String(ids.length));
  const total=ids.reduce((n,id)=>n+exerciseById(id).normalTimeTarget,0);
  if(ids.length>3)assert.ok(total<=SPRINT_BUDGET_SECONDS,String(total));
  assert.equal(new Set(ids).size,ids.length);
});
test('post-mortem : erreurs répétées de la session, une par type, avec leçon',()=>{
  const s=seed(),fail=(sessionId:string|null)=>{const a=startAttempt(s,exerciseById('ft_strlen'),'free',sessionId);a.runs.push({id:'r'+a.id,at:a.startedAt,correct:false,category:'edge_case',compileOutput:'',cases:[]});finishAttempt(s,a);return a;};
  fail(null);
  const session=startSession(s,'sprint');s.attempts.filter(a=>a.sessionId===session.id&&a.status==='active').forEach(a=>{a.status='finished';a.finishedAt=a.startedAt;});
  assert.deepEqual(recurringMistakes(s,session),[]);
  fail(session.id);
  const recurring=recurringMistakes(s,session);
  assert.equal(recurring.length,1);
  assert.equal(recurring[0].type,'edge_case');
  assert.ok(recurring[0].count>=2);
  assert.equal(recurring[0].lessonId,'strings');
});

test('post-mortem : échecs sous pression liés à leur leçon, forme compatible avec l’interface',()=>{
  const s=seed(),session=startSession(s,'simulation',Date.now(),()=>0);
  const a=s.attempts[0];a.runs.push({id:'r',at:a.startedAt,correct:false,category:'wrong_output',compileOutput:'',cases:[]});
  finishAttempt(s,a,Date.now(),true);finishSession(s,session);
  const report=postMortem(s,session),skills=exerciseById(session.exerciseIds[0]).skills;
  assert.deepEqual(report.pressureFailures,skills,'la liste plate d’identifiants reste intacte pour l’interface');
  assert.deepEqual(report.pressureFailureLessons,skills.map(id=>({skillId:id,lessonId:lessonForSkills([id])?.id??null})));
  assert.ok(report.pressureFailureLessons.every(x=>typeof x.lessonId==='string'),'chaque compétence en échec sous pression pointe une leçon');
  const sprint=startSession(s,'sprint');
  assert.deepEqual(postMortem(s,sprint).pressureFailureLessons,[],'un Sprint n’a pas d’échec sous pression');
});

test('profils de rang : un sujet actuel par niveau, durée, score pondéré, sans migration',()=>{
  const s=seed(),def=startSession(s,'simulation');assert.equal(def.profileId,undefined);assert.equal(def.timeTargetSeconds,examProfile.durationSeconds);finishSession(s,def);
  const r2=startSession(s,'simulation',Date.now(),()=>0,'next-rank02-v1');
  assert.equal(r2.profileId,'next-rank02-v1');assert.equal(r2.timeTargetSeconds,7200);assert.equal(r2.exerciseIds.length,4);
  r2.exerciseIds.forEach((id,i)=>assert.ok(exerciseById(id).exam?.some(p=>p.track==='rank02'&&p.level===i+1&&p.pool==='current')));
  assert.equal(simulationScore(r2,r2.exerciseIds.map((id,i)=>({exerciseId:id,correct:i===3}))),40);
  finishSession(s,r2);
  const next=pickSimulation(s,()=>0,'next-rank02-v1');assert.ok(next.every(id=>!r2.exerciseIds.includes(id)));
  const r3=startSession(s,'simulation',Date.now(),()=>0,'next-rank03-v1');assert.equal(r3.exerciseIds.length,2);
  r3.exerciseIds.forEach((id,i)=>assert.ok(exerciseById(id).exam?.some(p=>p.track==='rank03'&&p.level===i+1&&p.pool==='current')));
  finishSession(s,r3);assert.throws(()=>startSession(s,'simulation',Date.now(),()=>0,'inconnu'));
  for(const p of examProfiles.filter(x=>x.track))assert.deepEqual(p.levels,[...new Set(p.levels)].sort((a,b)=>a-b));
});

test('un profil inconnu ou renommé ne bloque jamais la clôture ni le score',()=>{
  const s=seed(),t=Date.now(),sim=startSession(s,'simulation',t,()=>0,'next-rank03-v1');
  assert.deepEqual(sim.levels,[1,2]);assert.equal(sim.levelPoints?.[1],sim.levelPoints?.[2]);
  sim.profileId='next-rank03-v2';
  assert.doesNotThrow(()=>reconcileClocks(s,t+sim.timeTargetSeconds*1000+1));
  assert.ok(sim.finishedAt);assert.equal(sim.score,0);
  assert.equal(simulationScore({...sim,profileId:'inconnu'},sim.exerciseIds.map((id,i)=>({exerciseId:id,correct:i===1}))),50);
  const old={...sim,levels:undefined,levelPoints:undefined,profileId:'inconnu'};
  assert.doesNotThrow(()=>simulationScore(old,sim.exerciseIds.map(id=>({exerciseId:id,correct:true}))));
  assert.equal(simulationScore(old,sim.exerciseIds.map(id=>({exerciseId:id,correct:true}))),100);
});
test('import : profileId et données figées sont normalisés',async()=>{
  const {importedState,exportFile}=await import('../src/server/backup.js');
  const s=seed(),sim=startSession(s,'simulation',Date.now(),()=>0,'next-rank03-v1');
  const roundtrip=(patch:(x:any)=>void)=>{const f=structuredClone(exportFile('u',s));patch(f.state.sessions[0]);return importedState(f).sessions[0];};
  assert.equal(roundtrip(x=>{x.profileId={a:1};}).profileId,undefined);
  assert.equal(roundtrip(x=>{x.profileId='../x y';}).profileId,undefined);
  assert.equal(roundtrip(x=>{x.profileId='next-rank03-v2';}).profileId,'next-rank03-v2');
  const bad=roundtrip(x=>{x.levels=['a'];});assert.equal(bad.levels,undefined);assert.equal(bad.levelPoints,undefined);
  assert.equal(roundtrip(x=>{x.levelPoints={1:'x',2:1};}).levelPoints,undefined);
  assert.deepEqual(roundtrip(()=>{}).levels,sim.levels);
});
