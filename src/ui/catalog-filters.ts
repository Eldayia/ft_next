import type {ExamPlacement} from '../core/types';
import {TRACK_LABELS,type Track} from './navigation';

// Logique pure du catalogue d'entraînement : tout est dérivé des données (exam, kind, category),
// aucune liste d'exercices ni de notions n'est codée ici.
export type ExerciseKind='function'|'program';
export type ExerciseState='untried'|'fragile'|'to-confirm'|'stable'|'due';
export interface CatalogExercise{
  id:string;title:string;category:string;skills:string[];
  prototype?:string;kind?:ExerciseKind;exam?:ExamPlacement[];color?:string;due?:boolean;
}
export interface Filters{track?:Track;level?:number;notion?:string;kind?:ExerciseKind;state?:ExerciseState;query?:string}
export interface FilterContext{skillTitle?:(id:string)=>string|undefined;attempts?:(exercise:CatalogExercise)=>number}
export interface LevelGroup<E>{level:number;items:E[];rank?:Track}

export const KIND_LABELS:Record<ExerciseKind,string>={function:'Fonction',program:'Programme'};
export const STATE_LABELS:Record<ExerciseState,string>={untried:'Non tenté',fragile:'À consolider','to-confirm':'À confirmer',stable:'Stable',due:'Révision due'};
export const STATES:readonly ExerciseState[]=['untried','fragile','to-confirm','stable','due'];

const placementsOf=(e:CatalogExercise)=>e.exam??[];
const fold=(text:string)=>text.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();

export function kindOf(e:CatalogExercise):ExerciseKind{
  return e.kind??(e.prototype?.includes('main(')?'program':'function');
}

// Placements qui font entrer l'exercice dans un parcours. Rank 0x et Piscine : pool courant ;
// Historique : tout placement hérité ; Fondamentaux : aucun placement d'examen.
export function placementsIn(e:CatalogExercise,track:Track):ExamPlacement[]{
  const list=placementsOf(e);
  switch(track){
    case 'fondamentaux':return list.filter(p=>p.track==='fundamentals');
    case 'historique':return list.filter(p=>p.pool==='legacy');
    default:return list.filter(p=>p.track===track&&p.pool==='current');
  }
}
export function inTrack(e:CatalogExercise,track:Track):boolean{
  if(track==='fondamentaux')return placementsOf(e).length===0||placementsOf(e).some(p=>p.track==='fundamentals');
  return placementsIn(e,track).length>0;
}

export function exerciseState(e:CatalogExercise,attempts:number):ExerciseState{
  if(e.due)return 'due';
  if(e.color==='red')return 'fragile';
  if(e.color==='green')return 'stable';
  return attempts>0?'to-confirm':'untried';
}

export function matchesQuery(e:CatalogExercise,query:string,skillTitle:FilterContext['skillTitle']):boolean{
  const needle=fold(query.trim());
  if(!needle)return true;
  const haystack=[e.title,e.id,e.category,...e.skills.map(id=>skillTitle?.(id)??id)].map(fold);
  return haystack.some(text=>text.includes(needle));
}

export function filterCatalog<E extends CatalogExercise>(list:readonly E[],filters:Filters,context:FilterContext={}):E[]{
  return list.filter(e=>{
    if(filters.track){
      if(!inTrack(e,filters.track))return false;
      if(filters.level&&!placementsIn(e,filters.track).some(p=>p.level===filters.level))return false;
    }
    if(filters.notion&&e.category!==filters.notion)return false;
    if(filters.kind&&kindOf(e)!==filters.kind)return false;
    if(filters.state&&exerciseState(e,context.attempts?.(e)??0)!==filters.state)return false;
    return matchesQuery(e,filters.query??'',context.skillTitle);
  });
}

export function levelsOf(list:readonly CatalogExercise[],track:Track):number[]{
  if(track==='fondamentaux')return [];
  return [...new Set(list.flatMap(e=>placementsIn(e,track).map(p=>p.level)))].sort((a,b)=>a-b);
}

// Groupes par niveau pour un parcours ; un exercice placé à plusieurs niveaux apparaît dans chacun.
// Dans « Historique », les niveaux de plusieurs rangs coexistent : un groupe par rang et par niveau.
export function groupByLevel<E extends CatalogExercise>(list:readonly E[],track:Track,level?:number):LevelGroup<E>[]{
  const groups=new Map<string,{level:number;rank?:Track;items:E[]}>();
  for(const e of list)for(const p of placementsIn(e,track)){
    if(level&&p.level!==level)continue;
    const rank=track==='historique'&&p.track!=='fundamentals'?p.track:undefined,key=(rank??'')+':'+p.level;
    const group=groups.get(key)??{level:p.level,rank,items:[]};
    if(!group.items.includes(e))group.items.push(e);
    groups.set(key,group);
  }
  return [...groups.entries()].sort((a,b)=>(a[1].rank??'').localeCompare(b[1].rank??'')||a[1].level-b[1].level).map(([,g])=>g.rank?g:{level:g.level,items:g.items});
}

export function notionsOf(list:readonly CatalogExercise[]):{name:string;count:number}[]{
  const counts=new Map<string,number>();
  for(const e of list)counts.set(e.category,(counts.get(e.category)??0)+1);
  return [...counts.entries()].sort((a,b)=>a[0].localeCompare(b[0],'fr')).map(([name,count])=>({name,count}));
}

export const groupTitle=(level:number,count:number,rank?:Track)=>`${rank?TRACK_LABELS[rank]+' · ':''}Niveau ${level} · ${count} exercice${count>1?'s':''}`;

function placementName(p:ExamPlacement){
  const track=p.track==='fundamentals'?TRACK_LABELS.fondamentaux:TRACK_LABELS[p.track];
  return p.track==='fundamentals'?track:`${track} · niveau ${p.level}${p.pool==='legacy'?' · historique':''}`;
}
const examName=(p:ExamPlacement)=>p.track==='fundamentals'?placementName(p):'Exam '+placementName(p);

// Ligne de la fiche : « Exam Rank 02 · niveau 3 · fonction ».
export function placementLine(e:CatalogExercise):string{
  const list=placementsOf(e),kind=KIND_LABELS[kindOf(e)].toLowerCase();
  const where=list.length?list.map(examName).join(' ; '):TRACK_LABELS.fondamentaux;
  return `${where} · ${kind}`;
}

// Badge court de la carte : placement dans le parcours affiché, sinon le premier placement.
export function placementBadge(e:CatalogExercise,track?:Track):string{
  const list=placementsOf(e),shown=track&&track!=='fondamentaux'?placementsIn(e,track):[];
  const p=shown[0]??list[0];
  if(!p||p.track==='fundamentals')return TRACK_LABELS.fondamentaux;
  return `${TRACK_LABELS[p.track]} · N${p.level}${p.pool==='legacy'?' · hist.':''}`;
}
