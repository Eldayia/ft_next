import {useSyncExternalStore} from 'react';

export const EDITOR_KEY='ft-next:editor';

export const KEYMAPS=[
  {id:'standard',label:'Standard'},
  {id:'vim',label:'Vim'},
  {id:'emacs',label:'Emacs'},
] as const;
export const EDITOR_FONTS=[
  {id:'system',label:'Monospace du système',stack:"ui-monospace,'Liberation Mono','DejaVu Sans Mono',Menlo,Consolas,monospace"},
  {id:'liberation',label:'Liberation Mono',stack:"'Liberation Mono',monospace"},
  {id:'dejavu',label:'DejaVu Sans Mono',stack:"'DejaVu Sans Mono',monospace"},
  {id:'consolas',label:'Consolas',stack:"Consolas,monospace"},
  {id:'menlo',label:'Menlo',stack:"Menlo,monospace"},
] as const;

export type Keymap=(typeof KEYMAPS)[number]['id'];
export type EditorFont=(typeof EDITOR_FONTS)[number]['id'];
export type EditorPrefs={
  keymap:Keymap;
  fontSize:number;
  fontFamily:EditorFont;
  wrap:boolean;
  autoClose:boolean;
  autocomplete:boolean;
  login:string;
  email:string;
  externalEditor:string;
  autoOpenIde:boolean;
};

export const FONT_SIZE_MIN=12;
export const FONT_SIZE_MAX=22;
export const IDENTITY_MAX=64;
export const DEFAULT_EDITOR_PREFS:Readonly<EditorPrefs>=Object.freeze({
  keymap:'standard',fontSize:14,fontFamily:'system',wrap:false,autoClose:true,autocomplete:false,
  login:'',email:'',externalEditor:'',autoOpenIde:false,
});

export const isKeymap=(value:unknown):value is Keymap=>KEYMAPS.some(keymap=>keymap.id===value);
export const isEditorFont=(value:unknown):value is EditorFont=>EDITOR_FONTS.some(font=>font.id===value);
export const fontStack=(id:EditorFont)=>EDITOR_FONTS.find(font=>font.id===id)!.stack;

// Les champs d'identité finissent dans un en-tête sur une seule ligne de 80 colonnes : pas de contrôle, pas d'espace de bord.
const identity=(value:unknown)=>typeof value==='string'?value.replace(/[\u0000-\u001f\u007f]/g,'').trim().slice(0,IDENTITY_MAX):'';

export function parseEditorPrefs(raw:string|null|undefined):EditorPrefs{
  let data:Record<string,unknown>={};
  try{
    const parsed=raw?JSON.parse(raw):null;
    if(parsed&&typeof parsed==='object'&&!Array.isArray(parsed))data=parsed as Record<string,unknown>;
  }catch{/* valeur illisible : réglages par défaut */}
  const d=DEFAULT_EDITOR_PREFS;
  const size=typeof data.fontSize==='number'&&Number.isFinite(data.fontSize)?Math.round(data.fontSize):d.fontSize;
  const flag=(value:unknown,fallback:boolean)=>typeof value==='boolean'?value:fallback;
  return {
    keymap:isKeymap(data.keymap)?data.keymap:d.keymap,
    fontSize:Math.min(FONT_SIZE_MAX,Math.max(FONT_SIZE_MIN,size)),
    fontFamily:isEditorFont(data.fontFamily)?data.fontFamily:d.fontFamily,
    wrap:flag(data.wrap,d.wrap),
    autoClose:flag(data.autoClose,d.autoClose),
    autocomplete:flag(data.autocomplete,d.autocomplete),
    login:identity(data.login),
    email:identity(data.email),
    externalEditor:typeof data.externalEditor==='string'&&/^[a-z0-9-]{1,32}$/.test(data.externalEditor)?data.externalEditor:'',
    autoOpenIde:flag(data.autoOpenIde,d.autoOpenIde),
  };
}

function readRaw(){
  try{return window.localStorage.getItem(EDITOR_KEY);}catch{return null;}
}
export function readEditorPrefs():EditorPrefs{return parseEditorPrefs(readRaw());}

// useSyncExternalStore exige un instantané stable tant que le contenu stocké ne change pas.
let cache:{raw:string|null;prefs:EditorPrefs}|null=null;
function snapshot():EditorPrefs{
  const raw=readRaw();
  if(!cache||cache.raw!==raw)cache={raw,prefs:parseEditorPrefs(raw)};
  return cache.prefs;
}

const listeners=new Set<()=>void>();
const notify=()=>{for(const listener of listeners)listener();};
export function setEditorPrefs(patch:Partial<EditorPrefs>){
  const next=parseEditorPrefs(JSON.stringify({...readEditorPrefs(),...patch}));
  try{window.localStorage.setItem(EDITOR_KEY,JSON.stringify(next));}catch{/* stockage indisponible : les réglages valent pour cette page */}
  cache={raw:readRaw(),prefs:next};
  notify();
}
function subscribe(listener:()=>void){
  listeners.add(listener);
  const onStorage=(event:StorageEvent)=>{if(event.key===null||event.key===EDITOR_KEY)listener();};
  window.addEventListener('storage',onStorage);
  return()=>{listeners.delete(listener);window.removeEventListener('storage',onStorage);};
}
export function useEditorPrefs():[EditorPrefs,(patch:Partial<EditorPrefs>)=>void]{
  const prefs=useSyncExternalStore(subscribe,snapshot,()=>DEFAULT_EDITOR_PREFS);
  return [prefs,setEditorPrefs];
}
