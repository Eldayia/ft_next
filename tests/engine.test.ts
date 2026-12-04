import {test} from 'node:test';import assert from 'node:assert/strict';
import {seed,recommend,startAttempt,finishAttempt,hardEligible,color,unlocked,isDue,choose,classify,examUrgency,priority,candidates,missingPrerequisites,weakestSkill,recommendedMode,lessonExerciseIds,iso} from '../src/core/engine.js';
import {skills} from '../content/skills.js';import {exerciseById,exercises} from '../content/exercises.js';
import {lessons,lessonForSkills} from '../content/lessons.js';import {lesson} from '../content/lesson-builders.js';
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

test('prérequis non maîtrisés : malus de priorité, jamais exclusion',()=>{
  const t=Date.parse('2026-01-05T12:00:00Z'),succ=exerciseById('fizzbuzz'),s=seed(t);
  for(let i=0;i<2;i++){const a=startAttempt(s,e,'free',null,t+i*1000);a.runs.push({id:'f'+i,at:a.startedAt,correct:false,category:'test_failure',compileOutput:'',cases:[]});finishAttempt(s,a,t+i*1000+500);}
  assert.equal(s.mastery.putnbr.recentFailures,2);
  assert.ok(missingPrerequisites(s,succ).includes('putnbr'));
  assert.ok(candidates(s,t+2000).some(c=>c.exercise.id==='fizzbuzz'),'le successeur d’une compétence fragile reste proposable');
  assert.doesNotThrow(()=>recommend(s,t+2000));
  s.mastery.putnbr.masteryProbability=.45;s.mastery.putnbr.recentFailures=2;
  const withMalus=priority(s,succ,t+2000);
  s.mastery.putnbr.recentFailures=0;
  assert.ok(Math.abs(priority(s,succ,t+2000)-withMalus-1)<1e-9,'un prérequis manquant coûte exactement 1 de priorité');
});

test('badge vert atteignable par un historique mixte, hors de portée d’une seule réussite libre',()=>{
  const t=Date.parse('2026-02-01T09:00:00Z'),day=86400_000,s=seed(t);
  const succeed=(id:string,mode:'free'|'timed_hard',at:number)=>{const x=exerciseById(id),a=startAttempt(s,x,mode,null,at);a.runs.push({id:'r'+id+at,at:a.startedAt,correct:true,category:null,compileOutput:'',cases:[]});finishAttempt(s,a,at+60000);return a;};
  succeed('ft_putnbr','free',t);
  assert.equal(color(s.mastery.putnbr),'gray','une seule réussite libre ne suffit jamais');
  succeed('fizzbuzz','free',t+60000);
  succeed('ft_putnbr','free',t+120000);
  assert.equal(color(s.mastery.putnbr),'gray');
  succeed('ft_putnbr','timed_hard',t+day+120000);
  assert.equal(color(s.mastery.putnbr),'gray','une première réussite sous pression laisse la robustesse sous le seuil');
  succeed('ft_putnbr','timed_hard',t+day+180000);
  assert.equal(color(s.mastery.putnbr),'green');
});

test('leçons : exercices liés résolus de façon déterministe, canonique en tête',()=>{
  const all=new Set(exercises.map(e=>e.id));
  for(const l of lessons){
    const ids=lessonExerciseIds(l);
    assert.equal(ids[0],l.exerciseId,l.id+' : l’exercice canonique doit ouvrir la liste');
    assert.ok(ids.every(id=>all.has(id)),l.id+' : identifiant d’exercice inconnu');
    assert.deepEqual(lessonExerciseIds(l),ids,l.id+' : la résolution doit être stable');
  }
  const arithmetic=lessons.find(l=>l.id==='arithmetic')!;
  for(const id of ['pgcd','lcm','add_prime_sum','fprime','max','do_op','tab_mult','paramsum'])
    assert.ok(lessonExerciseIds(arithmetic).includes(id),'arithmetic doit couvrir '+id);
  const explicit=lesson('explicit','Liste explicite',['strings'],'ft_strlen','Résumé.',[],[],['ft_putstr','ft_strlen','ft_strcpy']);
  assert.deepEqual(lessonExerciseIds(explicit),['ft_strlen','ft_putstr','ft_strcpy'],'liste explicite renvoyée telle quelle, canonique en tête');
});

test('recommandation : chaque facteur porte la leçon de l’exercice',()=>{
  const t=Date.parse('2026-05-01T09:00:00Z');
  const solid=(s:ReturnType<typeof seed>)=>{for(const m of Object.values(s.mastery)){m.masteryProbability=.9;m.successCount=3;m.recentFailures=0;m.uncertainty=.1;m.attemptCount=3;}};
  const check=(s:ReturnType<typeof seed>,factor:string)=>{const rec=recommend(s,t);assert.equal(rec.mainFactor,factor);assert.equal(rec.lessonId,lessonForSkills(rec.skills)?.id,factor+' : leçon incohérente');assert.ok(rec.lessonId,factor+' : leçon absente');};
  const cal=seed(t);solid(cal);check(cal,'calibration');
  const frag=seed(t);solid(frag);frag.mastery.putnbr.successCount=0;check(frag,'fragile');
  const due=seed(t);solid(due);for(const mem of Object.values(due.memory))mem.reviewDueAt=iso(t-3600_000);check(due,'review_due');
  const soon=seed(t);solid(soon);soon.profile={...soon.profile,targetDate:new Date(t+10*86400_000).toISOString().slice(0,10)};check(soon,'exam_soon');
  const rep=seed(t);for(let i=0;i<3;i++){const a=startAttempt(rep,e,'free',null,t+i*1000);a.runs.push({id:'r'+i,at:a.startedAt,correct:false,category:'test_failure',compileOutput:'',cases:[]});finishAttempt(rep,a,t+i*1000+500);}check(rep,'repeated_mistake');
});

test('le mode suit la compétence la plus faible, pas seulement la première',()=>{
  const t=Date.parse('2026-03-01T09:00:00Z'),s=seed(t);
  assert.equal(weakestSkill(s,e),'putnbr','à égalité, la première déclarée gagne');
  s.mastery.putnbr.masteryProbability=.8;s.mastery.putnbr.successCount=2;
  assert.equal(weakestSkill(s,e),'numbers');
  assert.equal(recommendedMode(s,e),'free','numbers jamais réussie garde l’entraînement libre');
  s.mastery.numbers.successCount=1;
  assert.equal(recommendedMode(s,e),'timed_normal');
  s.mastery.numbers.masteryProbability=.7;s.mastery.numbers.successCount=2;s.mastery['basics.chars'].masteryProbability=.7;s.mastery['basics.chars'].successCount=2;s.mastery.putchar.masteryProbability=.7;
  assert.equal(recommendedMode(s,e),'timed_hard');
});
