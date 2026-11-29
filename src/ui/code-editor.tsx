import React,{useEffect,useImperativeHandle,useRef,useState,useSyncExternalStore,type ReactNode,type Ref} from 'react';
import type {EditorController,EditorHandlers} from './code-editor/setup';
import type {EditorFeatures} from './code-editor/policy';
import {fontStack,type EditorPrefs} from './editor-prefs';
import {THEMES} from './theme';

export type CodeEditorHandle={setRemote:(code:string)=>void;insertHeader:()=>void;focus:()=>void};
export type CodeEditorProps={
  initial:string;
  onChange:(code:string)=>void;
  onRun:()=>void;
  onSave:()=>void;
  // Vrai tant qu'une mise à jour bloque la saisie : les frappes sont alors refusées, pas seulement masquées.
  locked:()=>boolean;
  features:EditorFeatures;
  prefs:EditorPrefs;
  fileName:string;
  words?:readonly string[];
  label?:string;
  readOnly?:boolean;
  busy?:boolean;
  finished?:boolean;
  banner?:ReactNode;
  ref?:Ref<CodeEditorHandle>;
};

function subscribeScheme(listener:()=>void){
  const observer=new MutationObserver(listener);
  observer.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
  return()=>observer.disconnect();
}
const isDark=()=>THEMES.find(theme=>theme.id===document.documentElement.dataset.theme)?.scheme!=='light';

export function CodeEditor(props:CodeEditorProps){
  const {initial,fileName,prefs,features,banner,ref}=props;
  const label=props.label??'Code C';
  const dark=useSyncExternalStore(subscribeScheme,isDark,()=>true);
  const host=useRef<HTMLDivElement>(null),controller=useRef<EditorController|null>(null),pendingRemote=useRef<string|null>(null);
  const latest=useRef(props);latest.current=props;
  const [state,setState]=useState<'loading'|'ready'|'failed'>('loading');
  const [fallbackText,setFallbackText]=useState(initial);
  const readOnly=!!props.readOnly||!!props.busy;
  const config={dark,keymap:features.keymap,closeBrackets:features.closeBrackets,autocomplete:features.autocomplete,wrap:features.wrap,readOnly,finished:!!props.finished,words:props.words??[],label};
  const configRef=useRef(config);configRef.current=config;

  useEffect(()=>{
    let cancelled=false;
    import('./code-editor/setup').then(({createEditor})=>{
      if(cancelled||!host.current)return;
      const handlers=():EditorHandlers=>({
        onChange:code=>latest.current.onChange(code),
        onRun:()=>latest.current.onRun(),
        onSave:()=>latest.current.onSave(),
        locked:()=>latest.current.locked(),
        header:()=>({file:latest.current.fileName,login:latest.current.prefs.login,email:latest.current.prefs.email}),
      });
      const created=createEditor(host.current,{doc:pendingRemote.current??latest.current.initial,config:configRef.current,handlers});
      pendingRemote.current=null;
      controller.current=created;
      setState('ready');
    }).catch(()=>{if(!cancelled){setFallbackText(pendingRemote.current??latest.current.initial);pendingRemote.current=null;setState('failed');}});
    return()=>{cancelled=true;controller.current?.destroy();controller.current=null;};
  },[]);

  useEffect(()=>{controller.current?.configure(config);});
  useEffect(()=>{controller.current?.remeasure();},[prefs.fontSize,prefs.fontFamily]);

  useImperativeHandle(ref,()=>({
    setRemote(code){
      if(controller.current)controller.current.setRemote(code);
      else if(state==='failed')setFallbackText(code);
      else pendingRemote.current=code;
    },
    insertHeader:()=>controller.current?.insertHeader(),
    focus:()=>controller.current?.focus(),
  }),[state]);

  const style={'--editor-size':prefs.fontSize+'px','--editor-font':fontStack(prefs.fontFamily)} as React.CSSProperties;
  const fallback=(
    <textarea className="code-fallback" aria-label={label} spellCheck={false} autoCapitalize="off" autoCorrect="off" value={fallbackText}
      readOnly={readOnly||!!props.finished} aria-readonly={readOnly||props.finished?true:undefined}
      onChange={event=>{if(latest.current.locked())return;setFallbackText(event.target.value);props.onChange(event.target.value);}}
      onKeyDown={event=>{
        if(props.finished||readOnly)return;
        if(event.key==='Tab'&&!event.shiftKey){
          event.preventDefault();
          const target=event.currentTarget,start=target.selectionStart,end=target.selectionEnd;
          if(latest.current.locked())return;
          const value=fallbackText.slice(0,start)+'\t'+fallbackText.slice(end);
          setFallbackText(value);props.onChange(value);
          requestAnimationFrame(()=>{target.selectionStart=target.selectionEnd=start+1;});
        }
        if(event.key==='Enter'&&(event.ctrlKey||event.metaKey)){event.preventDefault();props.onRun();}
      }}/>
  );
  return <div className="code-editor" style={style}>
    {banner}
    {state==='failed'?fallback:<>
      {state==='loading'&&<div className="code-editor-loading">Chargement de l’éditeur…</div>}
      <div ref={host} className="code-editor-host"/>
    </>}
  </div>;
}
