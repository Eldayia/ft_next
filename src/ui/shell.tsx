import React,{useEffect,useRef,useState,useSyncExternalStore} from 'react';
import {quitApp} from './api';
import {flushLocalDrafts,updateLocked} from './update-coordination';
import {useUpdateAvailability} from './update-notice';
import {THEMES,useTheme,type ThemeChoice} from './theme';
import {PAGES,PAGE_LABELS,SECTION_LABELS,toHash,type Crumb,type Page,type Route,type Section} from './navigation';

export function Icon({name}:{name:string}){const paths:Record<string,string>={now:'M5 12h14m-5-5 5 5-5 5',learn:'M3 5c4-2 7-1 9 1 2-2 5-3 9-1v14c-4-2-7-1-9 1-2-2-5-3-9-1zM12 6v14',sim:'M12 8v5l3 2M9 2h6M12 3v2M5 6l-2 2M21 13a9 9 0 1 1-18 0 9 9 0 0 1 18 0',progress:'M4 20V13h3v7M10 20V8h3v12M16 20V3h3v17',account:'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M4 21v-2a8 8 0 0 1 16 0v2',arrow:'M5 12h14m-5-5 5 5-5 5',code:'m8 7-5 5 5 5m8-10 5 5-5 5m-5 2 2-14',user:'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M4 21v-2a8 8 0 0 1 16 0v2'};return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]??paths.arrow}/></svg>;}

const MAIN_PAGES:Page[]=['now','learn','sim','progress'];
const MENU:{group:string;items:Section[]}[]=[
  {group:'Pratiquer',items:['entrainement','preparation-c']},
  {group:'Comprendre',items:['lecons']},
  {group:'Consolider',items:['revisions','faiblesses']},
  {group:'Séquences',items:['sprint']},
];
const keyOf=(page:Page)=>`Alt+${PAGES.indexOf(page)+1}`;
const goTo=(page:Page):Route=>page==='learn'?{page,section:'entrainement'}:{page};

export function ThemeSelect(){
  const [choice,setTheme]=useTheme();
  return <label className="theme-select">Thème
    <select value={choice} onChange={event=>setTheme(event.target.value as ThemeChoice)}>
      {THEMES.map(theme=><option key={theme.id} value={theme.id}>{theme.label}</option>)}
      <option value="system">Automatique (Mocha ou Latte)</option>
    </select>
  </label>;
}

export function ThemePicker(){
  const [choice,setTheme]=useTheme();
  const options:{id:ThemeChoice;label:string;preview?:readonly string[]}[]=[...THEMES,{id:'system',label:'Automatique (Mocha ou Latte selon ton appareil)'}];
  return <fieldset className="theme-fieldset">
    <legend>Apparence</legend>
    {options.map(option=><label key={option.id} className="theme-option">
      <input type="radio" name="theme" value={option.id} checked={choice===option.id} onChange={()=>setTheme(option.id)}/>
      {option.label}
      {option.preview&&<span className="swatches" aria-hidden="true">{option.preview.map(color=><i key={color} style={{background:color}}/>)}</span>}
    </label>)}
  </fieldset>;
}

const quitMessages:Record<string,string>={
  QUIT_BUSY:'Ft_Next est occupé (test, mise à jour ou action en cours). Réessaie dans un instant.',
  QUIT_UNAVAILABLE:'Cette installation ne peut pas être arrêtée depuis l’interface.',
};
let appStopped=false;
const stoppedListeners=new Set<()=>void>();
export function markStopped(){appStopped=true;for(const listener of stoppedListeners)listener();}
export function useStopped(){
  return useSyncExternalStore(listener=>{stoppedListeners.add(listener);return()=>{stoppedListeners.delete(listener);};},()=>appStopped,()=>false);
}
export function QuitControl({working}:{working:boolean}){
  const [step,setStep]=useState<'idle'|'confirm'|'busy'>('idle'),[message,setMessage]=useState('');
  const quitRef=useRef<HTMLButtonElement>(null),confirmRef=useRef<HTMLButtonElement>(null),opened=useRef(false);
  useEffect(()=>{
    if(step==='confirm'&&!opened.current){opened.current=true;confirmRef.current?.focus();}
    if(step==='idle'&&opened.current){opened.current=false;quitRef.current?.focus();}
  },[step]);
  async function confirm(){
    setStep('busy');setMessage('');
    try{
      // Les brouillons en cours sont enregistrés avant que le service ne s'arrête.
      await flushLocalDrafts();
      await quitApp();markStopped();
    }catch(error:any){setStep('confirm');setMessage(quitMessages[error?.message]??error?.message??'Arrêt impossible pour le moment.');}
  }
  if(step==='idle')return <button ref={quitRef} className="quit-button" onClick={()=>{setMessage('');setStep('confirm');}}>Quitter Ft_Next</button>;
  return <div className="quit-box" role="group" aria-label="Confirmation de l’arrêt">
    <p>{working?'Un travail est en cours : il sera enregistré avant l’arrêt. ':''}Arrêter Ft_Next sur cet ordinateur ? Ta progression est conservée.</p>
    {message&&<p role="alert" className="error">{message}</p>}
    <button ref={confirmRef} className="primary" disabled={step==='busy'} onClick={()=>{void confirm();}}>{step==='busy'?'Arrêt en cours…':'Confirmer l’arrêt'}</button>
    <button className="text-button" disabled={step==='busy'} onClick={()=>setStep('idle')}>Annuler</button>
  </div>;
}

export function Sidebar({route,go,locked,dueCount,username,canQuit,working}:{route:Route;go:(route:Route)=>void;locked:boolean;dueCount:number;username:string;canQuit:boolean;working:boolean}){
  const avatar=(username.trim()[0]??'?').toUpperCase();
  const current=(active:boolean)=>active?'page' as const:undefined;
  return <aside className="sidebar">
    <div className="brand"><img src="/ft_next.svg" alt=""/>Ft_Next<span className="local-tag">LOCAL</span></div>
    <nav aria-label="Navigation principale" className="sidebar-nav">
      {MAIN_PAGES.map(id=><React.Fragment key={id}>
        <button className="nav-item" aria-current={id==='learn'&&route.page==='learn'?'true':current(route.page===id)} aria-keyshortcuts={keyOf(id)} disabled={locked} onClick={()=>go(goTo(id))}><Icon name={id}/>{PAGE_LABELS[id]}<kbd aria-hidden="true">{keyOf(id)}</kbd></button>
        {id==='learn'&&route.page==='learn'&&<div className="subnav">
          {MENU.map(group=><React.Fragment key={group.group}>
            <p className="subnav-group">{group.group}</p>
            {group.items.map(section=><button key={section} className="menu-item" aria-current={current(route.section===section)} disabled={locked} onClick={()=>go({page:'learn',section})}>
              {SECTION_LABELS[section]}
              {section==='revisions'&&<><span className="count-badge" aria-hidden="true">{dueCount}</span><span className="sr-only"> ({dueCount} à revoir)</span></>}
            </button>)}
          </React.Fragment>)}
        </div>}
      </React.Fragment>)}
    </nav>
    {locked&&<p className="session-lock" role="note">Session en cours : termine-la ou clôture-la pour naviguer.</p>}
    <div className="sidebar-bottom">
      <div className="profile-button"><span className="avatar">{avatar}</span><div>{username}<small>Profil local</small></div></div>
      <button className="nav-item" aria-current={current(route.page==='account')} aria-keyshortcuts={keyOf('account')} disabled={locked} onClick={()=>go({page:'account'})}><Icon name="account"/>Compte et réglages<kbd aria-hidden="true">{keyOf('account')}</kbd></button>
      <ThemeSelect/>
      {canQuit&&<QuitControl working={working}/>}
    </div>
  </aside>;
}

export function focusUpdateNotice(){
  const notice=document.getElementById('update-notice');
  if(!notice)return false;
  notice.scrollIntoView?.({block:'nearest'});
  notice.focus();
  return true;
}

export function Breadcrumbs({items,interactive=true}:{items:Crumb[];interactive?:boolean}){
  return <nav aria-label="Fil d’Ariane" className="breadcrumbs"><ol>
    {items.map((crumb,index)=><li key={index}>{index===items.length-1
      ?<span aria-current="page">{crumb.label}</span>
      :interactive&&crumb.route?<a href={toHash(crumb.route)}>{crumb.label}</a>
      :<span>{crumb.label}</span>}</li>)}
  </ol></nav>;
}

export function Topbar({items,interactive,onHelp}:{items:Crumb[];interactive:boolean;onHelp:()=>void}){
  const version=useUpdateAvailability();
  return <header className="topbar">
    <Breadcrumbs items={items} interactive={interactive}/>
    <div className="topbar-actions">
      {version&&<button className="update-indicator" aria-keyshortcuts="Alt+U" onClick={focusUpdateNotice}>Mise à jour {version}<kbd aria-hidden="true">Alt+U</kbd></button>}
      <span className="local-status"><span/> Enregistré localement</span>
      <button className="text-button" aria-label="Raccourcis clavier" aria-keyshortcuts="?" onClick={onHelp}>?</button>
    </div>
  </header>;
}

export function ShortcutsHelp({open,onClose}:{open:boolean;onClose:()=>void}){
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const dialog=ref.current;if(!dialog)return;
    if(open&&!dialog.open)dialog.showModal?.();
    if(!open&&dialog.open)dialog.close();
  },[open]);
  return <dialog ref={ref} className="shortcuts" aria-labelledby="shortcuts-title" onClose={onClose}>
    <h2 id="shortcuts-title">Raccourcis clavier</h2>
    <dl>
      <dt><kbd>Alt</kbd> + <kbd>1</kbd> … <kbd>5</kbd></dt><dd>Maintenant, Apprendre, Simuler, Progrès, Compte</dd>
      <dt><kbd>/</kbd></dt><dd>Rechercher un exercice</dd>
      <dt><kbd>Alt</kbd> + <kbd>U</kbd></dt><dd>Aller à la mise à jour</dd>
      <dt><kbd>Échap</kbd></dt><dd>Revenir depuis une fiche ou une leçon</dd>
      <dt><kbd>?</kbd></dt><dd>Afficher cette aide</dd>
    </dl>
    <h3>Dans l’éditeur de code</h3>
    <dl>
      <dt><kbd>Tab</kbd> / <kbd>Maj</kbd> + <kbd>Tab</kbd></dt><dd>Insérer une tabulation, indenter ou désindenter</dd>
      <dt><kbd>Échap</kbd> puis <kbd>Tab</kbd></dt><dd>Sortir de l’éditeur au clavier</dd>
      <dt><kbd>Ctrl</kbd> + <kbd>Entrée</kbd></dt><dd>Compiler et tester</dd>
      <dt><kbd>Ctrl</kbd> + <kbd>Alt</kbd> + <kbd>H</kbd></dt><dd>Insérer ou mettre à jour l’en-tête 42</dd>
      <dt><kbd>Ctrl</kbd> + <kbd>F</kbd></dt><dd>Rechercher dans le code</dd>
      <dt><kbd>:w</kbd> / <kbd>:make</kbd></dt><dd>En mode Vim : enregistrer le brouillon / compiler et tester</dd>
    </dl>
    <p className="footnote">Les raccourcis sont inactifs dans un champ de saisie, pendant une session et pendant une mise à jour.</p>
    <button className="primary" onClick={onClose}>Fermer l’aide</button>
  </dialog>;
}

export function useShortcuts({disabled,go,back,openHelp}:{disabled:boolean;go:(route:Route)=>void;back?:()=>void;openHelp:()=>void}){
  const latest=useRef({disabled,go,back,openHelp});
  latest.current={disabled,go,back,openHelp};
  useEffect(()=>{
    const onKey=(event:KeyboardEvent)=>{
      const {disabled,go,back,openHelp}=latest.current;
      if(event.defaultPrevented||disabled||updateLocked())return;
      const target=event.target as HTMLElement|null;
      if(target?.closest?.('input,textarea,select,.cm-editor,[contenteditable=""],[contenteditable="true"]'))return;
      if(document.querySelector('dialog[open]'))return;
      if(event.altKey&&!event.ctrlKey&&!event.metaKey){
        const digit=/^Digit([1-5])$/.exec(event.code);
        if(digit){event.preventDefault();go(goTo(PAGES[Number(digit[1])-1]));}
        else if(event.code==='KeyU'&&focusUpdateNotice())event.preventDefault();
        return;
      }
      if(event.ctrlKey||event.metaKey)return;
      if(event.key==='/'){
        const search=document.querySelector<HTMLInputElement>('input[aria-label="Rechercher un exercice"]');
        if(search){event.preventDefault();search.focus();}
      }else if(event.key==='?'){event.preventDefault();openHelp();}
      else if(event.key==='Escape'&&back)back();
    };
    window.addEventListener('keydown',onKey);
    return()=>window.removeEventListener('keydown',onKey);
  },[]);
}
