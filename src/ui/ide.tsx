import React,{useEffect,useRef,useState} from 'react';
import {editors,workspaceCleanup,workspaceGet,workspaceOpen,type EditorId,type EditorInfo,type EditorsResponse,type WorkspaceConflict,type WorkspaceResolve,type WorkspaceView} from './api';
import {useEditorPrefs} from './editor-prefs';

const COMMANDS:Partial<Record<EditorId,string>>={vscode:'code',vscodium:'codium',clion:'clion',zed:'zed',sublime:'subl',gvim:'gvim',nvim:'nvim',vim:'vim',emacs:'emacs -nw'};

// Affichée seulement, jamais exécutée par Ft_Next.
export function shellCommand(editor:EditorId,dir:string,file:string):string{
  const windows=/^[A-Za-z]:\\/.test(dir)||dir.includes('\\');
  const command=COMMANDS[editor];
  // PowerShell : apostrophes doublées, `;` comme séparateur (le `&&` n'existe pas dans Windows PowerShell 5).
  if(windows){
    const ps=(value:string)=>`'${value.replace(/'/g,"''")}'`;
    return `Set-Location -LiteralPath ${ps(dir)}${command?`; ${command} ${ps(file)}`:''}`;
  }
  const quote=(value:string)=>`'${value.replace(/'/g,`'\\''`)}'`;
  return command?`cd ${quote(dir)} && ${command} ${quote(file)}`:`cd ${quote(dir)}`;
}

const size=(bytes:number|null)=>bytes===null?'taille inconnue':bytes<1024?`${bytes} o`:`${Math.round(bytes/1024)} Ko`;
const conflictReason:Record<WorkspaceConflict['reason'],string>={
  modified:'Le fichier a été modifié sur le disque depuis la dernière synchronisation.',
  'no-marker':'Un fichier existe déjà à cet endroit et ne vient pas de cette tentative.',
  'other-attempt':'Ce fichier appartient à une autre tentative.',
  unreadable:'Le fichier existant est illisible (UTF-8 attendu).',
};

export function ConflictNotice({conflict,onResolve,onCancel,busy}:{conflict:WorkspaceConflict;onResolve:(resolve:WorkspaceResolve)=>void;onCancel:()=>void;busy:boolean}){
  const options=conflict.options;
  return <div className="notice ide-conflict" role="alert">
    <p><strong>Un fichier différent existe déjà sur le disque.</strong></p>
    <p>{conflictReason[conflict.reason]} ({size(conflict.size)}{conflict.mtimeMs?`, modifié le ${new Date(conflict.mtimeMs).toLocaleString('fr-FR')}`:''}){conflict.detail?` ${conflict.detail}`:''}</p>
    <div className="row">
      {options.includes('keep-file')&&<button disabled={busy} onClick={()=>onResolve('keep-file')}>Garder le fichier du disque</button>}
      {options.includes('keep-app')&&<button disabled={busy} onClick={()=>onResolve('keep-app')}>Garder la version de l’application</button>}
      <button className="text-button" disabled={busy} onClick={onCancel}>Annuler</button>
    </div>
    <p className="footnote">Rien n’est détruit : « Garder la version de l’application » sauvegarde le fichier du disque dans un <code>.bak</code> du même dossier, « Garder le fichier du disque » y sauvegarde la version de l’application.</p>
  </div>;
}

function useCopy(){
  const [manual,setManual]=useState<{label:string;value:string}|null>(null);
  const [done,setDone]=useState('');
  const copy=async(label:string,value:string)=>{
    try{await navigator.clipboard.writeText(value);setManual(null);setDone(label+' copié.');}
    catch{setDone('');setManual({label,value});}
  };
  const field=manual&&<label className="ide-manual">{manual.label} : sélectionne puis copie (Ctrl+C)
    <input readOnly value={manual.value} onFocus={event=>event.currentTarget.select()} ref={node=>{node?.focus();node?.select();}}/></label>;
  return {copy,field,done};
}

export type IdePanelProps={
  attemptId:string;
  ide:boolean;
  restricted:boolean;
  busy:boolean;
  open:boolean;
  error:string;
  notice:string;
  conflict:WorkspaceConflict|null;
  forceable:boolean;
  onEnable:(editor:EditorId|null)=>void;
  onDisable:()=>void;
  onForce:()=>void;
  onResolve:(resolve:WorkspaceResolve)=>void;
  onCancelConflict:()=>void;
  onClose:()=>void;
};

export function IdePanel(p:IdePanelProps){
  const [prefs,setPrefs]=useEditorPrefs();
  const [info,setInfo]=useState<EditorsResponse|null>(null),[view,setView]=useState<WorkspaceView|null>(null),[message,setMessage]=useState(''),[pending,setPending]=useState(false);
  const {copy,field,done}=useCopy();
  useEffect(()=>{if(p.open||p.ide)editors().then(setInfo).catch(()=>{});},[p.open,p.ide]);
  useEffect(()=>{if(p.ide)workspaceGet(p.attemptId).then(setView).catch(()=>{});else setView(null);},[p.ide,p.attemptId]);
  const choices=(info?.editors??[]).filter(e=>e.kind!=='folder');
  const usable=(e:EditorInfo)=>e.available;
  const [chosen,setChosen]=useState<EditorId|''>('');
  const effective=(chosen||(choices.find(e=>e.id===prefs.externalEditor&&usable(e))?.id)||choices.find(usable)?.id||'') as EditorId|'';
  const run=async(fn:()=>Promise<unknown>)=>{setPending(true);setMessage('');try{await fn();}catch(e:any){setMessage(e.message);}finally{setPending(false);}};
  const open=(id:EditorId)=>run(async()=>{await workspaceOpen(p.attemptId,id);setMessage('');});
  if(!p.open&&!p.ide&&!p.conflict&&!p.error&&!p.notice)return null;
  const off=p.busy||pending;
  return <section className="ide-panel" aria-label="IDE externe">
    {p.notice&&<p className="notice">{p.notice}</p>}
    {p.conflict&&<ConflictNotice conflict={p.conflict} busy={off} onResolve={p.onResolve} onCancel={p.onCancelConflict}/>}
    {p.error&&<p role="alert" className="error">{p.error}</p>}
    {p.forceable&&<button disabled={off} onClick={p.onForce}>Quitter le mode IDE et garder la version de l’application</button>}
    {!p.ide&&p.open&&<>
      <h3>Travailler dans ton propre éditeur</h3>
      <p>Ft_Next crée le fichier dans un dossier de ton ordinateur. Pendant ce temps, le fichier sur disque fait foi et l’éditeur intégré passe en lecture seule. La compilation reste dans Ft_Next.</p>
      {p.restricted&&<p className="notice">Mode sans aide : désactive l’autocomplétion et l’assistant IA de ton IDE, qui n’existeront pas à l’examen.</p>}
      <div className="row ide-row">
        <label>Éditeur<select aria-label="Éditeur à ouvrir" value={effective} onChange={event=>setChosen(event.target.value as EditorId)}>
          {choices.map(e=><option key={e.id} value={e.id} disabled={!usable(e)}>{e.label}{usable(e)?'':' (indisponible)'}</option>)}
        </select></label>
        <button className="primary" disabled={off||!effective} onClick={()=>{if(effective)setPrefs({externalEditor:effective});p.onEnable(effective||null);}}>Activer et ouvrir</button>
        <button disabled={off} onClick={()=>p.onEnable(null)}>Activer sans ouvrir</button>
        <button className="text-button" disabled={off} onClick={p.onClose}>Fermer</button>
      </div>
      <label className="check"><input type="checkbox" checked={prefs.autoOpenIde} onChange={event=>setPrefs({autoOpenIde:event.target.checked,externalEditor:prefs.externalEditor||effective})}/> Ouvrir automatiquement chaque nouvel exercice dans cet éditeur</label>
    </>}
    {p.ide&&<>
      <h3>Mode IDE actif</h3>
      {p.restricted&&<p className="notice">Mode sans aide : désactive l’autocomplétion et l’assistant IA de ton IDE, qui n’existeront pas à l’examen.</p>}
      {view?<>
        <label className="ide-path">Fichier sur disque<input readOnly aria-label="Chemin du fichier sur disque" value={view.file} onFocus={event=>event.currentTarget.select()}/></label>
        <div className="row ide-row">
          <button disabled={off} onClick={()=>copy('Chemin',view.file)}>Copier le chemin</button>
          <button disabled={off} onClick={()=>copy('Commande',shellCommand((effective||'folder') as EditorId,view.dir,view.file))}>Copier la commande</button>
          <button disabled={off} onClick={()=>open('folder')}>Ouvrir le dossier</button>
          {effective&&<button disabled={off} onClick={()=>open(effective)}>Ouvrir avec {choices.find(e=>e.id===effective)?.label}</button>}
        </div>
        <label className="ide-select">Éditeur<select aria-label="Éditeur à ouvrir" value={effective} onChange={event=>setChosen(event.target.value as EditorId)}>
          {choices.map(e=><option key={e.id} value={e.id} disabled={!usable(e)}>{e.label}{usable(e)?'':' (indisponible)'}</option>)}
        </select></label>
        {view.error&&<p role="alert" className="error">{view.error}</p>}
      </>:<p>Lecture du dossier…</p>}
      {field}{done&&<p className="footnote" role="status">{done}</p>}
      {message&&<p role="alert" className="error">{message}</p>}
      <div className="row"><button disabled={off} onClick={p.onDisable}>Revenir à l’éditeur intégré</button></div>
    </>}
  </section>;
}

export function ExternalIdeSettings(){
  const [prefs,setPrefs]=useEditorPrefs();
  const [info,setInfo]=useState<EditorsResponse|null>(null),[error,setError]=useState(''),[report,setReport]=useState(''),[busy,setBusy]=useState(false);
  const reload=()=>editors().then(value=>{setInfo(value);setError('');}).catch((e:any)=>setError(e.message));
  const first=useRef(true);
  useEffect(()=>{if(first.current){first.current=false;void reload();}},[]);
  const list=info?.editors??[];
  const cleanup=async()=>{setBusy(true);setReport('');try{const r=await workspaceCleanup();setReport(`${r.removed.length} fichier(s) inutilisé(s) supprimé(s), ${r.kept.length} élément(s) conservé(s) car modifiés ou inconnus.`);}catch(e:any){setError(e.message);}finally{setBusy(false);}};
  return <div className="detail ide-settings"><h2>IDE externe</h2>
    <p>Tu peux travailler un exercice dans ton éditeur habituel : Ft_Next écrit le fichier dans un dossier de ton ordinateur et compile ce que tu y enregistres.</p>
    {error&&<p role="alert" className="error">{error}</p>}
    {info&&<>
      <p className="footnote">Dossier des rendus : <code>{info.workspaceRoot??'indisponible'}</code>{info.workspaceError?` (${info.workspaceError})`:''}</p>
      <ul className="ide-list">{list.map(e=><li key={e.id} className={e.available?'available':'unavailable'}><span className="status-dot" aria-hidden="true"/><strong>{e.label}</strong><small>{e.available?'détecté':'indisponible'}{!e.available&&e.reason?` — ${e.reason}`:''}</small></li>)}</ul>
      <label className="settings-grid"><span>Éditeur préféré</span><select aria-label="Éditeur externe préféré" value={prefs.externalEditor} onChange={event=>setPrefs({externalEditor:event.target.value})}>
        <option value="">Aucun</option>{list.filter(e=>e.kind!=='folder'&&e.available).map(e=><option key={e.id} value={e.id}>{e.label}</option>)}
      </select></label>
      <label className="check"><input type="checkbox" checked={prefs.autoOpenIde} onChange={event=>setPrefs({autoOpenIde:event.target.checked})}/> Ouvrir automatiquement chaque nouvel exercice dans l’éditeur préféré</label>
      <h3>Commande personnalisée</h3>
      <p>Elle se règle uniquement dans un fichier local, jamais depuis l’interface : <code>{info.config.path}</code> {info.config.configured?'(chargé)':'(absent ou sans commande)'}</p>
      {info.config.error&&<p role="alert" className="error">{info.config.error}</p>}
      <pre className="ide-example">{info.config.example}</pre>
      <div className="row"><button onClick={()=>void reload()}>Recharger la configuration</button></div>
    </>}
    <h3>Nettoyage</h3>
    <p>Supprime les dossiers des tentatives terminées, sauf les fichiers que tu as modifiés ou ajoutés.</p>
    <div className="row"><button disabled={busy} onClick={cleanup}>Nettoyer les dossiers terminés</button></div>
    {report&&<p className="footnote" role="status">{report}</p>}
  </div>;
}
