import {test} from 'node:test';import assert from 'node:assert/strict';
import {seed,recommend,startAttempt,finishAttempt,hardEligible,color,unlocked,isDue,choose,classify,examUrgency,priority} from '../src/core/engine.js';
import {skills} from '../content/skills.js';import {exerciseById} from '../content/exercises.js';
const e=exerciseById('ft_putnbr');
test('graphe sans cycle, toutes les références résolues',()=>{const visit=(id:string,path:string[])=>{assert.ok(!path.includes(id));const s=skills.find(x=>x.id===id);assert.ok(s);for(const p of s.prerequisites)visit(p,[...path,id]);};for(const s of skills)visit(s.id,[]);});
test('calibration initiale et tirage protégé',()=>{const s=seed();assert.equal(recommend(s).exerciseId,'ft_putnbr');assert.equal(Object.values(s.mastery).filter(m=>color(m)==='green').length,0);assert.equal(hardEligible(s,e),false);assert.equal(unlocked(s,exerciseById('malloc')),true);for(let i=0;i<100;i++)assert.ok(unlocked(s,choose(s,'random',()=>i/100)));});
test('Attempt → Evidence → Mastery, idempotence et révision due',()=>{const t=Date.parse('2026-01-01T12:00:00Z'),s=seed(t);const a=startAttempt(s,e,'free',null,t);a.runs.push({id:'r',at:new Date(t).toISOString(),correct:true,category:null,compileOutput:'',cases:[]});finishAttempt(s,a,t+1000);assert.ok(s.mastery.putnbr.masteryProbability>.3);assert.notEqual(color(s.mastery.putnbr),'green');assert.equal(s.evidence.length,e.skills.length);finishAttempt(s,a,t+2000);assert.equal(s.evidence.length,e.skills.length);assert.equal(isDue(s,e,t+2*86400000),true);});
test('la lenteur et les aides modèrent la preuve, Hard reste accessible sans historique',()=>{const t=Date.now(),fast=seed(t),slow=seed(t);for(const s of [fast,slow]){for(const m of Object.values(s.mastery)){m.masteryProbability=.8;m.successCount=3;}}const a=startAttempt(fast,e,'timed_hard',null,t),b=startAttempt(slow,e,'timed_normal',null,t);b.helpLevel=2;for(const x of [a,b])x.runs.push({id:'x',at:new Date(t).toISOString(),correct:true,category:null,compileOutput:'',cases:[]});finishAttempt(fast,a,t+60000);finishAttempt(slow,b,t+700000);assert.equal(b.withinTargetTime,false);assert.ok(fast.mastery.putnbr.robustness>slow.mastery.putnbr.robustness);assert.ok(fast.evidence[0].strength>slow.evidence[0].strength);const fresh=startAttempt(seed(t),e,'timed_hard',null,t);assert.equal(fresh.code,e.starter);});
test('classifier distingue compilation, prototype, timeout, format, limite',()=>{assert.equal(classify('conflicting types',1,'',''),'prototype_error');assert.equal(classify('error',1,'',''),'compile_error');assert.equal(classify('',137,'',''),'timeout');assert.equal(classify('',139,'',''),'segfault');assert.equal(classify('',0,'a\n','a'),'formatting_error');assert.equal(classify('',0,'b','a',true),'edge_case');});

test('date d’examen : urgence nulle loin ou après, croissante sur les 30 derniers jours',()=>{
  const now=Date.parse('2026-06-01T12:00:00'),s=seed(now),day=(n:number)=>new Date(now+n*86400_000).toISOString().slice(0,10);
  assert.equal(examUrgency(s,now),0);
  s.profile.targetDate=day(60);assert.equal(examUrgency(s,now),0);
  s.profile.targetDate=day(-1);assert.equal(examUrgency(s,now),0);
  s.profile.targetDate=day(20);const far=examUrgency(s,now);
  s.profile.targetDate=day(3);const near=examUrgency(s,now);
  assert.ok(far>0&&near>far&&near<=1);
  const before=priority({...s,profile:{...s.profile,targetDate:null}},e,now);
  assert.ok(priority(s,e,now)>before);
  assert.equal(recommend(s,now).mainFactor==='exam_soon'||recommend(s,now).mainFactor!=='calibration',true);
});
