import {useSyncExternalStore} from 'react';

export const THEME_KEY='ft-next:theme';

export const THEMES=[
  {id:'mocha',label:'Catppuccin Mocha',scheme:'dark',themeColor:'#1e1e2e',preview:['#1e1e2e','#181825','#89b4fa','#cdd6f4']},
  {id:'macchiato',label:'Catppuccin Macchiato',scheme:'dark',themeColor:'#24273a',preview:['#24273a','#1e2030','#8aadf4','#cad3f5']},
  {id:'frappe',label:'Catppuccin Frappé',scheme:'dark',themeColor:'#303446',preview:['#303446','#292c3c','#8caaee','#c6d0f5']},
  {id:'latte',label:'Catppuccin Latte',scheme:'light',themeColor:'#eff1f5',preview:['#eff1f5','#e6e9ef','#2058c8','#4c4f69']},
  {id:'classic-dark',label:'Sombre classique',scheme:'dark',themeColor:'#090b0f',preview:['#090b0f','#0e1117','#6b8cff','#f2f4f7']},
  {id:'neutral-light',label:'Clair neutre',scheme:'light',themeColor:'#f7f8fa',preview:['#f7f8fa','#ffffff','#3556cc','#1b1f27']},
] as const;

export type ThemeId=(typeof THEMES)[number]['id'];
export type ThemeChoice=ThemeId|'system';
export const DEFAULT_THEME:ThemeId='mocha';
export const SYSTEM_DARK:ThemeId='mocha';
export const SYSTEM_LIGHT:ThemeId='latte';

export function isThemeId(value:unknown):value is ThemeId{
  return typeof value==='string'&&THEMES.some(theme=>theme.id===value);
}
export function parseThemeChoice(raw:string|null|undefined):ThemeChoice{
  return raw==='system'||isThemeId(raw)?raw:DEFAULT_THEME;
}
export function resolveTheme(choice:ThemeChoice,prefersLight:boolean):ThemeId{
  return choice==='system'?(prefersLight?SYSTEM_LIGHT:SYSTEM_DARK):choice;
}
export function readTheme():ThemeChoice{
  try{return parseThemeChoice(window.localStorage.getItem(THEME_KEY));}catch{return DEFAULT_THEME;}
}
function prefersLight(){
  try{return window.matchMedia('(prefers-color-scheme: light)').matches;}catch{return false;}
}
export function applyTheme(choice:ThemeChoice=readTheme()){
  const id=resolveTheme(choice,prefersLight());
  const theme=THEMES.find(candidate=>candidate.id===id)!;
  const root=document.documentElement;
  root.dataset.theme=id;
  root.style.colorScheme=theme.scheme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content',theme.themeColor);
}

const listeners=new Set<()=>void>();
function notify(){for(const listener of listeners)listener();}
export function setTheme(choice:ThemeChoice){
  try{window.localStorage.setItem(THEME_KEY,choice);}catch{/* stockage indisponible : le choix vaut pour cette page */}
  applyTheme(choice);
  notify();
}
function subscribe(listener:()=>void){
  listeners.add(listener);
  const onStorage=(event:StorageEvent)=>{
    if(event.key!==null&&event.key!==THEME_KEY)return;
    applyTheme();listener();
  };
  const media=window.matchMedia?.('(prefers-color-scheme: light)');
  const onMedia=()=>{if(readTheme()==='system')applyTheme('system');};
  window.addEventListener('storage',onStorage);
  media?.addEventListener('change',onMedia);
  return()=>{
    listeners.delete(listener);
    window.removeEventListener('storage',onStorage);
    media?.removeEventListener('change',onMedia);
  };
}
export function useTheme():[ThemeChoice,(choice:ThemeChoice)=>void]{
  const choice=useSyncExternalStore(subscribe,readTheme,()=>DEFAULT_THEME);
  return [choice,setTheme];
}
