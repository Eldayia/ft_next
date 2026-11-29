import type {Mode} from '../../core/types';
import type {EditorPrefs,Keymap} from '../editor-prefs';

export type EditorFeatures={
  keymap:Keymap;
  closeBrackets:boolean;
  autocomplete:boolean;
  wrap:boolean;
};

const restricted=(mode:Mode)=>mode==='timed_hard'||mode==='simulation';

// Le compilateur reste la seule source de retour : ni lint ni infobulle, et en Hard/Simulation ni fermeture automatique ni complétion.
export function editorFeatures(mode:Mode,prefs:Pick<EditorPrefs,'keymap'|'autoClose'|'autocomplete'|'wrap'>):EditorFeatures{
  const help=!restricted(mode);
  return {keymap:prefs.keymap,closeBrackets:help&&prefs.autoClose,autocomplete:help&&prefs.autocomplete,wrap:prefs.wrap};
}

export type MinimalChange={from:number;to:number;insert:string};

const isLowSurrogate=(code:number)=>code>=0xdc00&&code<=0xdfff;
const isHighSurrogate=(code:number)=>code>=0xd800&&code<=0xdbff;

// Remplacement minimal de `current` par `next` (préfixe et suffixe communs), pour garder curseur et défilement.
export function minimalChange(current:string,next:string):MinimalChange|null{
  if(current===next)return null;
  const max=Math.min(current.length,next.length);
  let start=0;
  while(start<max&&current.charCodeAt(start)===next.charCodeAt(start))start++;
  if(start>0&&isHighSurrogate(current.charCodeAt(start-1)))start--;
  let end=0;
  while(end<max-start&&current.charCodeAt(current.length-1-end)===next.charCodeAt(next.length-1-end))end++;
  if(end>0&&isLowSurrogate(current.charCodeAt(current.length-end)))end--;
  return {from:start,to:current.length-end,insert:next.slice(start,next.length-end)};
}
