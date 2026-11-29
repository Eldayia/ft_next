import React,{useState} from 'react';
import {Icon} from './shell';
import {TRACKS,TRACK_LABELS,type Section,type Track} from './navigation';
import {KIND_LABELS,STATES,STATE_LABELS,filterCatalog,groupByLevel,groupTitle,inTrack,kindOf,levelsOf,notionsOf,placementBadge,type ExerciseKind,type ExerciseState} from './catalog-filters';

interface Props{
  data:any;
  section:Section;
  // En Entraînement, parcours et niveau vivent dans l'adresse ; ailleurs ils restent locaux.
  track?:Track;
  level?:number;
  routed:boolean;
  onRoute:(track?:Track,level?:number)=>void;
  onOpen:(id:string)=>void;
  onNext:()=>void;
  badge:(color:string)=>React.ReactNode;
}

export function TrainingCatalog({data,section,track:routeTrack,level:routeLevel,routed,onRoute,onOpen,onNext,badge}:Props){
  const [query,setQuery]=useState(''),[notion,setNotion]=useState(''),[kind,setKind]=useState<ExerciseKind|''>(''),[state,setState]=useState<ExerciseState|''>('');
  const [local,setLocal]=useState<{track?:Track;level?:number}>({});
  const track=routed?routeTrack:local.track,level=routed?routeLevel:local.level;
  const choose=(nextTrack?:Track,nextLevel?:number)=>{if(routed)onRoute(nextTrack,nextLevel);else setLocal({track:nextTrack,level:nextLevel});};
  const scoped:any[]=data.catalog.filter((e:any)=>section==='revisions'?e.due:section==='faiblesses'?e.weak:true);
  const attempts=(e:any)=>data.skills.find((s:any)=>s.id===e.skills[0])?.attemptCount??0;
  const context={skillTitle:(id:string)=>data.skills.find((s:any)=>s.id===id)?.title,attempts};
  const inScope=filterCatalog(scoped,{track,level});
  const list=filterCatalog(scoped,{track,level,notion:notion||undefined,kind:kind||undefined,state:state||undefined,query},context);
  const tracks=TRACKS.filter(t=>scoped.some(e=>inTrack(e,t)));
  const levels=track?levelsOf(scoped,track):[];
  const notions=notionsOf(filterCatalog(scoped,{track,level}));
  if(notion&&!notions.some(n=>n.name===notion))notions.push({name:notion,count:0});

  const cards=(items:any[])=><div className="exercise-grid">{items.map(e=><button className="exercise-card" key={e.id} onClick={()=>onOpen(e.id)}><div className="row between"><span className="code-symbol"><Icon name="code"/></span>{badge(e.color)}</div><h3>{e.title}</h3><p>{e.category} <span className="separator">/</span> {e.estimatedMinutes} min</p><div className="row between"><small>{!e.available?'Bientôt disponible':'Niveau interne '+e.difficulty}</small><span className="placement-badge">{placementBadge(e,track)}</span><Icon name="arrow"/></div></button>)}</div>;
  const groups=track&&track!=='fondamentaux'?groupByLevel(list,track,level):null;

  return <>
    <div className="toolbar">
      <div className="filters" role="group" aria-label="Parcours">
        <button className={!track?'active':''} onClick={()=>choose()}>Tous</button>
        {tracks.map(t=><button className={track===t?'active':''} key={t} onClick={()=>choose(t)}>{TRACK_LABELS[t]}</button>)}
      </div>
      {track&&levels.length>0&&<div className="filters" role="group" aria-label="Niveau">
        <button className={!level?'active':''} onClick={()=>choose(track)}>Tous niveaux</button>
        {levels.map(n=><button className={level===n?'active':''} key={n} onClick={()=>choose(track,n)}>Niveau {n}</button>)}
      </div>}
      <div className="filter-row">
        <input aria-label="Rechercher un exercice" placeholder="Rechercher une notion…" value={query} onChange={e=>setQuery(e.target.value)}/>
        <select aria-label="Notion" value={notion} onChange={e=>setNotion(e.target.value)}><option value="">Toutes les notions</option>{notions.map(n=><option key={n.name} value={n.name}>{n.name} ({n.count})</option>)}</select>
        <select aria-label="Type" value={kind} onChange={e=>setKind(e.target.value as ExerciseKind|'')}><option value="">Fonction ou programme</option>{(['function','program'] as ExerciseKind[]).filter(k=>inScope.some(e=>kindOf(e)===k)).map(k=><option key={k} value={k}>{KIND_LABELS[k]}</option>)}</select>
        <select aria-label="État" value={state} onChange={e=>setState(e.target.value as ExerciseState|'')}><option value="">Tous les états</option>{STATES.map(s=><option key={s} value={s}>{STATE_LABELS[s]}</option>)}</select>
      </div>
    </div>
    {!list.length?<div className="empty"><h2>{section==='revisions'?'Aucune révision due pour le moment.':'Aucun exercice dans cette sélection.'}</h2><p>{section==='revisions'?'Les échéances apparaîtront après tes premières tentatives.':'Essaie un autre filtre ou reprends ta prochaine étape.'}</p><button onClick={onNext}>Voir ma prochaine étape →</button></div>
    :groups?groups.map(g=><section className="level-group" key={(g.rank??'')+g.level} aria-label={`${g.rank?TRACK_LABELS[g.rank]+' · ':''}Niveau ${g.level}`}><h2 className="level-title">{groupTitle(g.level,g.items.length,g.rank)}</h2>{cards(g.items)}</section>)
    :cards(list)}
  </>;
}
