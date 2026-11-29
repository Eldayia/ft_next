export type Page='now'|'learn'|'sim'|'progress'|'account';
export type Section='entrainement'|'preparation-c'|'lecons'|'revisions'|'faiblesses'|'sprint';
export type Track='rank02'|'rank03'|'rank04'|'piscine'|'historique'|'fondamentaux';

// Une route décrit un contexte (page, rubrique, leçon ou axe ouvert) et au plus une
// surcouche : fiche d'exercice, atelier (tentative) ou session.
export interface Route{
  page:Page;
  section?:Section;
  lessonId?:string;
  axis?:string;
  track?:Track;
  level?:number;
  exerciseId?:string;
  attemptId?:string;
  sessionId?:string;
}
export interface Crumb{label:string;route?:Route}
export interface CrumbLookup{
  exercise?:(id:string)=>string|undefined;
  lesson?:(id:string)=>string|undefined;
  axis?:(id:string)=>string|undefined;
  attemptExercise?:(attemptId:string)=>{id:string;title:string}|undefined;
}

export const PAGES:readonly Page[]=['now','learn','sim','progress','account'];
export const PAGE_LABELS:Record<Page,string>={now:'Maintenant',learn:'Apprendre',sim:'Simuler',progress:'Progrès',account:'Compte et réglages'};
export const SECTIONS:readonly Section[]=['entrainement','preparation-c','lecons','revisions','faiblesses','sprint'];
export const SECTION_LABELS:Record<Section,string>={entrainement:'Entraînement','preparation-c':'Préparation C',lecons:'Leçons',revisions:'Révisions dues',faiblesses:'Faiblesses',sprint:'Sprint'};
export const TRACKS:readonly Track[]=['rank02','rank03','rank04','piscine','historique','fondamentaux'];
export const TRACK_LABELS:Record<Track,string>={rank02:'Rank 02',rank03:'Rank 03',rank04:'Rank 04',piscine:'Piscine',historique:'Historique',fondamentaux:'Fondamentaux'};
export const TRACK_SLUGS:Record<Track,string>={rank02:'rang-02',rank03:'rang-03',rank04:'rang-04',piscine:'piscine',historique:'historique',fondamentaux:'fondamentaux'};
export const DEFAULT_SECTION:Section='entrainement';
export const DEFAULT_ROUTE:Route={page:'now'};

const PAGE_SLUGS:Record<Page,string>={now:'maintenant',learn:'apprendre',sim:'simuler',progress:'progres',account:'compte'};
// Anciens intitulés (Session recommandée, Exo classique, Aléatoire) : redirigés vers l'Entraînement.
const SECTION_ALIASES:Record<string,Section>={recommandee:'entrainement',classique:'entrainement',aleatoire:'entrainement'};
const OVERLAYS={exercice:'exerciseId',tentative:'attemptId',session:'sessionId'} as const;

const validLevel=(level:unknown):level is number=>typeof level==='number'&&Number.isInteger(level)&&level>=1&&level<=99;
const levelSlug=(level:number)=>'niveau-'+level;

export function normalizeRoute(route:Route):Route{
  const next:Route={page:route.page};
  if(route.page==='learn'){
    next.section=route.section??DEFAULT_SECTION;
    if(next.section==='lecons'&&route.lessonId)next.lessonId=route.lessonId;
    if(next.section==='preparation-c'&&route.axis)next.axis=route.axis;
    if(next.section==='entrainement'&&route.track&&TRACKS.includes(route.track)){
      next.track=route.track;
      if(route.track!=='fondamentaux'&&validLevel(route.level))next.level=route.level;
    }
  }
  if(route.sessionId&&(route.page==='sim'||next.section==='sprint'))next.sessionId=route.sessionId;
  else if(route.attemptId)next.attemptId=route.attemptId;
  else if(route.exerciseId)next.exerciseId=route.exerciseId;
  return next;
}
export function contextOf(route:Route):Route{
  const {exerciseId:_e,attemptId:_a,sessionId:_s,...context}=normalizeRoute(route);
  return context;
}
export function toHash(route:Route):string{
  const r=normalizeRoute(route),parts=[PAGE_SLUGS[r.page]];
  if(r.section)parts.push(r.section);
  if(r.lessonId)parts.push(r.lessonId);
  if(r.axis)parts.push(r.axis);
  if(r.track)parts.push(TRACK_SLUGS[r.track]);
  if(r.level)parts.push(levelSlug(r.level));
  if(r.exerciseId)parts.push('exercice',r.exerciseId);
  if(r.attemptId)parts.push('tentative',r.attemptId);
  if(r.sessionId)parts.push('session',r.sessionId);
  return '#/'+parts.map(encodeURIComponent).join('/');
}
export function parseHash(hash:string):Route{
  let segments:string[];
  try{segments=hash.replace(/^#\/?/,'').split('/').filter(Boolean).map(decodeURIComponent);}
  catch{return {...DEFAULT_ROUTE};}
  const page=PAGES.find(candidate=>PAGE_SLUGS[candidate]===segments[0]);
  if(!page)return {...DEFAULT_ROUTE};
  const overlayAt=segments.findIndex((segment,index)=>index>0&&segment in OVERLAYS&&segments[index+1]!==undefined);
  const context=overlayAt<0?segments.slice(1):segments.slice(1,overlayAt);
  const route:Route={page};
  if(page==='learn'){
    const slug=context[0];
    route.section=SECTIONS.find(section=>section===slug)??SECTION_ALIASES[slug]??DEFAULT_SECTION;
    if(route.section==='lecons'&&context[1])route.lessonId=context[1];
    if(route.section==='preparation-c'&&context[1])route.axis=context[1];
    if(route.section==='entrainement'){
      const track=TRACKS.find(candidate=>TRACK_SLUGS[candidate]===context[1]);
      if(track){
        route.track=track;
        const level=/^niveau-([1-9][0-9]?)$/.exec(context[2]??'');
        if(level)route.level=Number(level[1]);
      }
    }
  }
  if(overlayAt>=0){
    const key=OVERLAYS[segments[overlayAt] as keyof typeof OVERLAYS];
    route[key]=segments[overlayAt+1];
  }
  return normalizeRoute(route);
}
export function sameRoute(a:Route,b:Route){return toHash(a)===toHash(b);}

export function crumbs(route:Route,lookup:CrumbLookup={}):Crumb[]{
  const r=normalizeRoute(route),context=contextOf(r),chain:Crumb[]=[];
  if(r.page==='learn'){
    chain.push({label:PAGE_LABELS.learn,route:{page:'learn',section:DEFAULT_SECTION}});
    chain.push({label:SECTION_LABELS[r.section!],route:{page:'learn',section:r.section}});
    if(r.lessonId)chain.push({label:lookup.lesson?.(r.lessonId)??'Leçon',route:context});
    if(r.axis)chain.push({label:lookup.axis?.(r.axis)??'Axe',route:context});
    if(r.track)chain.push({label:TRACK_LABELS[r.track],route:{page:'learn',section:r.section,track:r.track}});
    if(r.level)chain.push({label:'Niveau '+r.level,route:context});
  }else chain.push({label:PAGE_LABELS[r.page],route:context});
  const overlay:Crumb[]=[];
  if(r.sessionId)overlay.push({label:'Session'});
  else if(r.attemptId){
    const exercise=lookup.attemptExercise?.(r.attemptId);
    if(exercise)overlay.push({label:exercise.title,route:{...context,exerciseId:exercise.id}});
    overlay.push({label:'Atelier'});
  }else if(r.exerciseId)overlay.push({label:lookup.exercise?.(r.exerciseId)??'Exercice'});
  // Le dernier maillon est la page courante : pas de lien.
  if(!overlay.length)delete chain[chain.length-1].route;
  return [...chain,...overlay];
}
export function titleFor(route:Route,lookup:CrumbLookup={}){
  return [...crumbs(route,lookup).map(crumb=>crumb.label)].reverse().join(' · ')+' — Ft_Next';
}
