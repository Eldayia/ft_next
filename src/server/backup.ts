import {exercises} from '../../content/exercises.js';
import {ensureSkillState,refresh,progress,event} from '../core/engine.js';
import {reconcileClocks} from '../core/sessions.js';
import type {LearnerState} from '../core/types.js';

export const EXPORT_FORMAT=1;
export type ExportFile={app:'Ft_Next';format:number;exportedAt:string;username:string;state:LearnerState};

const fail=(message:string)=>Object.assign(new Error(message),{status:400});
const isObject=(v:unknown):v is Record<string,any>=>typeof v==='object'&&v!==null&&!Array.isArray(v);

// Clés qui détournent les prototypes via [[Set]] (Object.assign, littéraux) : absentes de tout export légitime, refusées partout dans le JSON importé.
const UNSAFE_KEYS=new Set(['__proto__','constructor','prototype']);
// Un export réel s'arrête à 7 niveaux (attempts[].runs[].cases[]) ; au-delà, imbrication déraisonnable (JSON.parse accepte 200 000 niveaux, structuredClone lève alors un RangeError).
const MAX_DEPTH=64;

// Parcourt itérativement tout le graphe JSON (objets et tableaux) avant toute utilisation : aucune clé de prototype, aucune imbrication déraisonnable.
function assertSafeJson(root:unknown){
  const stack:[unknown,number][]=[[root,0]];
  while(stack.length){
    const [value,depth]=stack.pop()!;
    if(typeof value!=='object'||value===null)continue;
    if(depth>MAX_DEPTH)throw fail('Sauvegarde Ft_Next invalide : imbrication trop profonde.');
    if(Array.isArray(value)){for(const item of value)stack.push([item,depth+1]);continue;}
    for(const key of Object.keys(value)){
      if(UNSAFE_KEYS.has(key))throw fail(`Sauvegarde Ft_Next invalide : clé « ${key} » interdite.`);
      stack.push([(value as Record<string,unknown>)[key],depth+1]);
    }
  }
}

// Remplace le contenu de `target` par les seules propriétés propres énumérables de `source`, via defineProperty : aucun setter ([[Set]]) n'est déclenché, le prototype de `target` ne bouge pas.
export function replaceState<T extends object>(target:T,source:T):T{
  for(const key of Object.keys(target))delete (target as any)[key];
  for(const key of Object.keys(source))Object.defineProperty(target,key,{value:(source as any)[key],enumerable:true,configurable:true,writable:true});
  return target;
}

// Profil et données figées d'une session : toute valeur invalide est retirée, le score se rabat alors sur les points par position.
const PROFILE_ID=/^[A-Za-z0-9._-]{1,64}$/;
function normalizeProfileFields(session:Record<string,any>){
  if(session.profileId!==undefined&&(typeof session.profileId!=='string'||!PROFILE_ID.test(session.profileId)))delete session.profileId;
  const n=session.exerciseIds.length;
  const levels=session.levels;
  if(levels!==undefined&&!(Array.isArray(levels)&&levels.length===n&&levels.every((l:unknown)=>Number.isInteger(l)&&(l as number)>0&&(l as number)<100))){delete session.levels;delete session.levelPoints;}
  const pts=session.levelPoints;
  if(pts!==undefined&&(session.levels===undefined||!isObject(pts)||!Object.values(pts).every(v=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=1000)||!session.levels.every((l:number)=>l in pts)))delete session.levelPoints;
  if(session.levelPoints===undefined)delete session.levels;
}

export function exportFile(username:string,state:LearnerState):ExportFile{
  return {app:'Ft_Next',format:EXPORT_FORMAT,exportedAt:new Date().toISOString(),username,state};
}

// Vérifie un fichier exporté puis le rend utilisable par le moteur. Toute
// incohérence lève une erreur : l'état courant n'est alors pas modifié.
export function importedState(file:unknown):LearnerState{
  if(!isObject(file)||(file.app!=='Ft_Next'&&file.app!=='next')||!isObject(file.state))throw fail('Ce fichier n’est pas une sauvegarde Ft_Next.');
  if(file.format!==EXPORT_FORMAT)throw fail('Cette sauvegarde provient d’une version de Ft_Next non prise en charge.');
  assertSafeJson(file);
  const state=structuredClone(file.state) as LearnerState;
  if(state.schemaVersion!==1||!isObject(state.profile))throw fail('Sauvegarde Ft_Next invalide : version du profil inconnue.');
  for(const key of ['attempts','evidence','mistakes','sessions','events'] as const)if(!Array.isArray(state[key]))throw fail(`Sauvegarde Ft_Next invalide : « ${key} » manquant.`);
  for(const key of ['mastery','memory','lessonsViewed'] as const)if(!isObject(state[key]))throw fail(`Sauvegarde Ft_Next invalide : « ${key} » manquant.`);
  const known=new Set(exercises.map(e=>e.id));
  for(const a of state.attempts){
    if(!isObject(a)||typeof a.id!=='string'||!known.has(a.exerciseId)||!Array.isArray(a.runs))throw fail('Sauvegarde Ft_Next invalide : une tentative référence un exercice inconnu.');
    a.running=false;
    delete a.workspace;
  }
  for(const session of state.sessions){
    if(!isObject(session)||!Array.isArray(session.exerciseIds)||!Array.isArray(session.attemptIds)||!session.exerciseIds.every(id=>known.has(id)))throw fail('Sauvegarde Ft_Next invalide : une session référence un exercice inconnu.');
    normalizeProfileFields(session);
  }
  try{
    ensureSkillState(state);reconcileClocks(state);refresh(state);progress(state);
  }catch{
    throw fail('Sauvegarde Ft_Next invalide : la progression ne peut pas être relue.');
  }
  event(state,'progress_imported',{exportedAt:typeof file.exportedAt==='string'?file.exportedAt:null});
  return state;
}
