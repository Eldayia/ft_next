import {exercises} from '../../content/exercises.js';
import {ensureSkillState,refresh,progress,event} from '../core/engine.js';
import {reconcileClocks} from '../core/sessions.js';
import type {LearnerState} from '../core/types.js';

export const EXPORT_FORMAT=1;
export type ExportFile={app:'Ft_Next';format:number;exportedAt:string;username:string;state:LearnerState};

const fail=(message:string)=>Object.assign(new Error(message),{status:400});
const isObject=(v:unknown):v is Record<string,any>=>typeof v==='object'&&v!==null&&!Array.isArray(v);

export function exportFile(username:string,state:LearnerState):ExportFile{
  return {app:'Ft_Next',format:EXPORT_FORMAT,exportedAt:new Date().toISOString(),username,state};
}

// Vérifie un fichier exporté puis le rend utilisable par le moteur. Toute
// incohérence lève une erreur : l'état courant n'est alors pas modifié.
export function importedState(file:unknown):LearnerState{
  if(!isObject(file)||(file.app!=='Ft_Next'&&file.app!=='next')||!isObject(file.state))throw fail('Ce fichier n’est pas une sauvegarde Ft_Next.');
  if(file.format!==EXPORT_FORMAT)throw fail('Cette sauvegarde provient d’une version de Ft_Next non prise en charge.');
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
  }
  try{
    ensureSkillState(state);reconcileClocks(state);refresh(state);progress(state);
  }catch{
    throw fail('Sauvegarde Ft_Next invalide : la progression ne peut pas être relue.');
  }
  event(state,'progress_imported',{exportedAt:typeof file.exportedAt==='string'?file.exportedAt:null});
  return state;
}
