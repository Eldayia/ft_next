import {spawn as nodeSpawn,type ChildProcess,type SpawnOptions} from 'node:child_process';
import {accessSync,closeSync,constants as C,fstatSync,lstatSync,openSync,readSync,statSync} from 'node:fs';
import path from 'node:path';

// Lancement d'un éditeur externe. Le serveur construit seul l'argv (chemins
// dérivés côté serveur, jamais fournis par le client) et lance sans shell.
// La seule commande libre vient de .local/editor.json, jamais de l'API.
export type PresetId='vscode'|'vscodium'|'clion'|'zed'|'sublime'|'gvim'|'nvim'|'vim'|'emacs';
export type EditorId=PresetId|'custom'|'folder';
export const EDITOR_IDS:EditorId[]=['vscode','vscodium','clion','zed','sublime','gvim','nvim','vim','emacs','custom','folder'];
export const isEditorId=(value:unknown):value is EditorId=>typeof value==='string'&&(EDITOR_IDS as string[]).includes(value);

export type LaunchErrorCode='UNAVAILABLE'|'NOT_FOUND'|'CONFIG'|'RATE_LIMIT'|'EXITED'|'SPAWN';
export class LaunchError extends Error{
  constructor(message:string,readonly code:LaunchErrorCode,readonly status=400){super(message);}
}

export type ConfigStat={isFile:boolean;uid:number;mode:number;size:number};
export type ConfigFile={stat:ConfigStat;parent:{uid:number;mode:number}|null;read:()=>string;close:()=>void};
export type LaunchDeps={
  platform:NodeJS.Platform;
  env:NodeJS.ProcessEnv;
  home:string;
  isExecutable:(file:string)=>boolean;
  spawn:(bin:string,argv:string[],options:SpawnOptions)=>ChildProcess;
  exists:(file:string)=>boolean;
  // Ouvre editor.json : fstat et lecture sur le MÊME descripteur (pas de fenêtre entre contrôle et lecture).
  openConfig:(file:string)=>ConfigFile|null;
  uid:number|null;
  graceMs?:number;
};
export function realDeps():LaunchDeps{
  const platform=process.platform;
  return {
    platform,env:process.env,home:process.env.HOME??process.env.USERPROFILE??'',
    isExecutable:file=>{
      try{
        if(platform==='win32')return !lstatSync(file).isDirectory()&&/\.exe$/i.test(file);
        if(!statSync(file).isFile())return false;
        accessSync(file,C.X_OK);return true;
      }catch{return false;}
    },
    spawn:(bin,argv,options)=>nodeSpawn(bin,argv,options),
    exists:file=>{try{lstatSync(file);return true;}catch{return false;}},
    openConfig:file=>{
      let fd:number;
      try{fd=openSync(file,C.O_RDONLY|(C.O_NONBLOCK??0));}
      catch(e:any){if(e.code==='ENOENT'||e.code==='ENOTDIR')return null;throw e;}
      try{
        const st=fstatSync(fd);
        let parent:ConfigFile['parent']=null;
        try{const ps=statSync(path.dirname(file));parent={uid:ps.uid,mode:ps.mode};}catch{/* contrôle ignoré */}
        return {stat:{isFile:st.isFile(),uid:st.uid,mode:st.mode,size:st.size},parent,
          read:()=>{const buf=Buffer.alloc(Math.min(st.size,CONFIG_LIMITS.fileBytes)+1);const n=readSync(fd,buf,0,buf.length,0);return buf.subarray(0,n).toString('utf8');},
          close:()=>closeSync(fd)};
      }catch(e){closeSync(fd);throw e;}
    },
    uid:typeof process.getuid==='function'?process.getuid():null,
  };
}
const pathLib=(platform:NodeJS.Platform)=>platform==='win32'?path.win32:path.posix;

// ------------------------------------------------------------ environnement

const STRIPPED=new Set(['NODE_OPTIONS','NODE_PATH','ELECTRON_RUN_AS_NODE','NEXT_PORT','NEXT_TEST_DATABASE']);
export function sanitizeEnv(env:NodeJS.ProcessEnv,platform:NodeJS.Platform=process.platform):NodeJS.ProcessEnv{
  const out:NodeJS.ProcessEnv={};
  for(const [name,value] of Object.entries(env)){
    if(value===undefined)continue;
    const key=platform==='win32'?name.toUpperCase():name;
    if(key.startsWith('FT_NEXT_')||STRIPPED.has(key)||/^(ELECTRON_|VSCODE_|NPM_)/i.test(name))continue;
    out[name]=value;
  }
  return out;
}
export function hasDisplay(deps:Pick<LaunchDeps,'platform'|'env'>){
  if(deps.platform!=='linux')return true;
  return Boolean(deps.env.DISPLAY||deps.env.WAYLAND_DISPLAY);
}

// ---------------------------------------------------- résolution des binaires

function pathDirs(deps:LaunchDeps){
  const pl=pathLib(deps.platform);
  const value=deps.env.PATH??deps.env.Path??'';
  // Les entrées relatives du PATH (« . ») ne sont jamais suivies.
  return value.split(pl.delimiter).filter(dir=>dir&&pl.isAbsolute(dir));
}
function extraDirs(deps:LaunchDeps){
  if(deps.platform==='win32'||!deps.home)return deps.platform==='win32'?[]:['/usr/local/bin','/usr/bin','/bin'];
  const h=deps.home;
  if(deps.platform==='darwin')return [`${h}/.local/bin`,'/opt/homebrew/bin','/usr/local/bin','/usr/bin','/bin'];
  return [`${h}/.local/bin`,'/snap/bin','/var/lib/flatpak/exports/bin',`${h}/.local/share/flatpak/exports/bin`,
    `${h}/.local/share/JetBrains/Toolbox/scripts`,'/usr/local/bin','/usr/bin','/bin'];
}
// Sans `which` : on parcourt PATH puis des emplacements usuels. Sous Windows,
// seuls les .exe sont acceptés (Node refuse .cmd/.bat sans shell).
export function findExecutable(names:string[],deps:LaunchDeps,options:{parents?:string[];absolute?:string[]}={}):string|null{
  const pl=pathLib(deps.platform);
  const win=deps.platform==='win32';
  const dirs=[...pathDirs(deps)];
  // Le dossier parent d'une entrée PATH n'est cherché que si elle contient le lanceur (ex. bin\\code.cmd).
  if(options.parents)for(const dir of [...dirs])if(options.parents.some(marker=>deps.exists(pl.join(dir,marker))))dirs.push(pl.dirname(dir));
  dirs.push(...extraDirs(deps));
  for(const absolute of options.absolute??[])if(pl.isAbsolute(absolute)&&deps.isExecutable(absolute))return absolute;
  for(const name of names){
    const file=win&&!/\.exe$/i.test(name)?name+'.exe':name;
    for(const dir of dirs){
      const candidate=pl.join(dir,file);
      if(deps.isExecutable(candidate))return candidate;
    }
  }
  return null;
}

// ---------------------------------------------------------------- préréglages

type Paths={dir:string;file:string};
type Preset={id:PresetId;label:string;kind:'gui'|'terminal';linux:string[];win:string[];parents?:string[];winAbsolute?:(env:NodeJS.ProcessEnv)=>string[];macApps?:string[];args:(p:Paths)=>string[]};
const NO_MODELINE=(file:string)=>['--cmd','set nomodeline','--cmd','autocmd BufReadPre * setlocal nomodeline','--',file];
const local=(env:NodeJS.ProcessEnv,...parts:string[])=>env.LOCALAPPDATA?[path.win32.join(env.LOCALAPPDATA,...parts)]:[];
const programs=(env:NodeJS.ProcessEnv,...parts:string[])=>[env.ProgramFiles,env.PROGRAMFILES].filter((v,i,a):v is string=>!!v&&a.indexOf(v)===i).map(root=>path.win32.join(root,...parts));
export const PRESETS:Preset[]=[
  {id:'vscode',label:'VS Code',kind:'gui',linux:['code','com.visualstudio.code'],win:['Code.exe'],parents:['code.cmd'],
    winAbsolute:env=>[...local(env,'Programs','Microsoft VS Code','Code.exe'),...programs(env,'Microsoft VS Code','Code.exe')],
    macApps:['Visual Studio Code.app/Contents/Resources/app/bin/code'],args:p=>[p.dir,p.file]},
  {id:'vscodium',label:'VSCodium',kind:'gui',linux:['codium','vscodium','com.vscodium.codium'],win:['VSCodium.exe'],parents:['codium.cmd'],
    winAbsolute:env=>[...local(env,'Programs','VSCodium','VSCodium.exe'),...programs(env,'VSCodium','VSCodium.exe')],
    macApps:['VSCodium.app/Contents/Resources/app/bin/codium'],args:p=>[p.dir,p.file]},
  {id:'clion',label:'CLion',kind:'gui',linux:['clion','clion.sh','com.jetbrains.CLion'],win:['clion64.exe'],
    winAbsolute:env=>local(env,'Programs','CLion','bin','clion64.exe'),macApps:['CLion.app/Contents/MacOS/clion'],args:p=>[p.dir]},
  {id:'zed',label:'Zed',kind:'gui',linux:['zed','zeditor','dev.zed.Zed'],win:['zed.exe'],macApps:['Zed.app/Contents/MacOS/cli'],args:p=>[p.dir,p.file]},
  {id:'sublime',label:'Sublime Text',kind:'gui',linux:['subl','sublime_text'],win:['subl.exe'],
    winAbsolute:env=>programs(env,'Sublime Text','subl.exe'),macApps:['Sublime Text.app/Contents/SharedSupport/bin/subl'],args:p=>[p.dir,p.file]},
  {id:'gvim',label:'gVim',kind:'gui',linux:['gvim'],win:['gvim.exe'],args:p=>NO_MODELINE(p.file)},
  {id:'nvim',label:'Neovim (terminal)',kind:'terminal',linux:['nvim'],win:['nvim.exe'],args:p=>NO_MODELINE(p.file)},
  {id:'vim',label:'Vim (terminal)',kind:'terminal',linux:['vim'],win:['vim.exe'],args:p=>NO_MODELINE(p.file)},
  // Les variables locales de fichier (-*- eval: -*-) sont désactivées : le contenu peut venir d'un autre blaze.
  {id:'emacs',label:'Emacs (terminal)',kind:'terminal',linux:['emacs'],win:['emacs.exe'],
    args:p=>['-nw','--eval','(setq enable-local-variables :none enable-local-eval nil)',p.file]},
];
const presetById=(id:string)=>PRESETS.find(p=>p.id===id);
function resolvePreset(preset:Preset,deps:LaunchDeps){
  const win=deps.platform==='win32';
  // macOS : outils en ligne de commande livrés dans les bundles .app usuels (système puis utilisateur).
  const mac=deps.platform==='darwin'?(preset.macApps??[]).flatMap(app=>['/Applications',...(deps.home?[path.posix.join(deps.home,'Applications')]:[])].map(root=>path.posix.join(root,app))):[];
  return findExecutable(win?preset.win:preset.linux,deps,{parents:win?preset.parents:undefined,absolute:win?preset.winAbsolute?.(deps.env):mac});
}

// -------------------------------------------------------------------- terminal

export type TerminalSpec={bin:string;wrap:(cmd:string[],dir:string)=>string[]};
const direct=(cmd:string[])=>cmd;
const dashE=(cmd:string[])=>['-e',...cmd];
const TERMINALS:{names:string[];wrap:TerminalSpec['wrap']}[]=[
  {names:['xdg-terminal-exec'],wrap:direct},
  {names:['kitty','foot'],wrap:direct},
  {names:['alacritty','ghostty','konsole','tilix','xterm'],wrap:dashE},
  {names:['wezterm'],wrap:(cmd,dir)=>['start','--cwd',dir,'--',...cmd]},
  {names:['gnome-terminal','ptyxis'],wrap:cmd=>['--',...cmd]},
  // -e d'xfce4-terminal re-découpe une chaîne : seul -x prend un argv.
  {names:['xfce4-terminal'],wrap:cmd=>['-x',...cmd]},
  {names:['x-terminal-emulator'],wrap:dashE},
];
// Ordre : terminal du fichier de config, $TERMINAL, xdg-terminal-exec, kitty/foot,
// puis les terminaux en -e, wezterm, gnome-terminal/ptyxis, xfce4-terminal, enfin x-terminal-emulator.
export function detectTerminal(deps:LaunchDeps,configured?:string[]):TerminalSpec|null{
  const pl=pathLib(deps.platform);
  const resolveName=(name:string)=>pl.isAbsolute(name)?(deps.isExecutable(name)?name:null):/[\\/\s]/.test(name)?null:findExecutable([name],deps);
  if(configured?.length){
    const bin=resolveName(configured[0]);
    return bin?{bin,wrap:cmd=>[...configured.slice(1),...cmd]}:null;
  }
  const fromEnv=deps.env.TERMINAL?.trim();
  if(fromEnv){
    const bin=resolveName(fromEnv);
    if(bin)return {bin,wrap:dashE};
  }
  for(const terminal of TERMINALS)for(const name of terminal.names){
    const bin=findExecutable([name],deps);
    if(bin)return {bin,wrap:terminal.wrap};
  }
  return null;
}

// ---------------------------------------------------------- fichier editor.json

export type CustomEditor={label:string;argv:string[];terminal:boolean};
export type EditorConfig={custom?:CustomEditor;terminal?:string[]};
export type ConfigLoad={path:string;config:EditorConfig|null;error:string|null};
export const CONFIG_LIMITS={elements:32,elementLength:1024,totalLength:16384,fileBytes:65536,labelLength:40};
export const CONFIG_EXAMPLE='{"version":1,"custom":{"label":"Mon éditeur","argv":["/usr/bin/mon-editeur","{file}"],"terminal":false},"terminal":{"argv":["kitty"]}}';
const REFUSED_WINDOWS_EXT=/\.(bat|cmd|ps1)[. ]*$/i;
const hasControl=(value:string)=>/[\u0000-\u001f\u007f]/.test(value);
function checkArgv(value:unknown,what:string,platform:NodeJS.Platform):string[]{
  if(!Array.isArray(value)||!value.length)throw new Error(`${what} : « argv » doit être un tableau non vide.`);
  if(value.length>CONFIG_LIMITS.elements)throw new Error(`${what} : ${CONFIG_LIMITS.elements} éléments au maximum.`);
  let total=0;
  for(const item of value){
    if(typeof item!=='string'||item.includes('\0'))throw new Error(`${what} : chaque élément d’argv doit être une chaîne.`);
    if(item.length>CONFIG_LIMITS.elementLength)throw new Error(`${what} : un élément dépasse ${CONFIG_LIMITS.elementLength} caractères.`);
    total+=item.length;
  }
  if(total>CONFIG_LIMITS.totalLength)throw new Error(`${what} : argv trop long (${CONFIG_LIMITS.totalLength} caractères au total).`);
  if(!value[0])throw new Error(`${what} : le premier élément (programme) est vide.`);
  if(platform==='win32'&&REFUSED_WINDOWS_EXT.test(value[0]))throw new Error(`${what} : les scripts .bat, .cmd et .ps1 sont refusés ; indique un .exe.`);
  return value;
}
export function parseEditorConfig(raw:string,platform:NodeJS.Platform):EditorConfig{
  let data:any;
  try{data=JSON.parse(raw);}catch{throw new Error('editor.json n’est pas du JSON valide.');}
  if(typeof data!=='object'||data===null||Array.isArray(data)||data.version!==1)throw new Error('editor.json : « version » doit valoir 1.');
  const config:EditorConfig={};
  if(data.custom!==undefined){
    const c=data.custom;
    if(typeof c!=='object'||c===null||Array.isArray(c))throw new Error('editor.json : « custom » doit être un objet.');
    const label=c.label===undefined?'Commande personnalisée':c.label;
    if(typeof label!=='string'||!label||label.length>CONFIG_LIMITS.labelLength||hasControl(label))throw new Error(`editor.json : « label » doit faire 1 à ${CONFIG_LIMITS.labelLength} caractères.`);
    if(c.terminal!==undefined&&typeof c.terminal!=='boolean')throw new Error('editor.json : « terminal » doit être un booléen.');
    config.custom={label,argv:checkArgv(c.argv,'editor.json custom',platform),terminal:c.terminal===true};
  }
  if(data.terminal!==undefined){
    const t=data.terminal;
    if(typeof t!=='object'||t===null||Array.isArray(t))throw new Error('editor.json : « terminal » doit être un objet.');
    config.terminal=checkArgv(t.argv,'editor.json terminal',platform);
  }
  return config;
}
export function loadEditorConfig(file:string,deps:LaunchDeps):ConfigLoad{
  const result=(config:EditorConfig|null,error:string|null):ConfigLoad=>({path:file,config,error});
  let handle:ConfigFile|null=null;
  try{
    handle=deps.openConfig(file);
    if(!handle)return result(null,null);
    const {stat:st,parent}=handle;
    if(!st.isFile)return result(null,'editor.json n’est pas un fichier régulier.');
    if(st.size>CONFIG_LIMITS.fileBytes)return result(null,'editor.json est trop volumineux.');
    if(deps.platform!=='win32'){
      if(deps.uid!==null&&st.uid!==deps.uid)return result(null,'editor.json doit appartenir à l’utilisateur qui lance Ft_Next.');
      if(st.mode&0o022)return result(null,'editor.json est modifiable par d’autres comptes : retire ces droits (chmod go-w).');
      if(parent&&((deps.uid!==null&&parent.uid!==deps.uid)||(parent.mode&0o022)))return result(null,'Le dossier de editor.json doit appartenir à ton compte et ne pas être modifiable par d’autres.');
    }
    return result(parseEditorConfig(handle.read(),deps.platform),null);
  }catch(e:any){return result(null,e?.message?String(e.message):'editor.json illisible.');}
  finally{try{handle?.close();}catch{/* ignoré */}}
}

export function substitute(argv:string[],values:{file:string;dir:string;line?:number}){
  const map:Record<string,string>={file:values.file,dir:values.dir,line:String(values.line??1)};
  return argv.map(item=>item.replace(/\{(file|dir|line)\}/g,(_m,key:string)=>map[key]));
}

// ------------------------------------------------------------------ détection

export type EditorInfo={id:EditorId;label:string;kind:'gui'|'terminal'|'folder'|'custom';available:boolean;reason?:string};
const NO_DISPLAY='Aucune session graphique (DISPLAY / WAYLAND_DISPLAY absents).';
export function detectEditors(deps:LaunchDeps,load:ConfigLoad):EditorInfo[]{
  const display=hasDisplay(deps);
  const terminal=deps.platform==='win32'?true:detectTerminal(deps,load.config?.terminal)!==null;
  const list:EditorInfo[]=PRESETS.map(preset=>{
    const base={id:preset.id,label:preset.label,kind:preset.kind};
    if(!display)return {...base,available:false,reason:NO_DISPLAY};
    if(!resolvePreset(preset,deps))return {...base,available:false,reason:'Introuvable sur cette machine.'};
    if(preset.kind==='terminal'&&!terminal)return {...base,available:false,reason:'Aucun terminal graphique détecté.'};
    return {...base,available:true};
  });
  const custom=load.config?.custom;
  if(custom){
    const missing=resolveCustomBin(custom.argv[0],deps)===null;
    list.push({id:'custom',label:custom.label,kind:'custom',
      ...(custom.terminal&&!display?{available:false,reason:NO_DISPLAY}:missing?{available:false,reason:'Programme introuvable.'}:custom.terminal&&!terminal?{available:false,reason:'Aucun terminal graphique détecté.'}:{available:true})});
  }else list.push({id:'custom',label:'Commande personnalisée',kind:'custom',available:false,reason:load.error??'Non configurée (voir editor.json).'});
  list.push(display?{id:'folder',label:'Ouvrir le dossier',kind:'folder',available:true}:{id:'folder',label:'Ouvrir le dossier',kind:'folder',available:false,reason:NO_DISPLAY});
  return list;
}

// -------------------------------------------------------------------- lancement

export type LaunchSpec={bin:string;argv:string[];cwd:string;ignoreExit:boolean};
function resolveCustomBin(name:string,deps:LaunchDeps):string|null{
  const pl=pathLib(deps.platform);
  if(pl.isAbsolute(name))return deps.isExecutable(name)?name:null;
  if(/[\\/]/.test(name))return null;
  return findExecutable([name],deps);
}
function terminalLaunch(cmd:string[],paths:Paths,deps:LaunchDeps,configured?:string[]):Omit<LaunchSpec,'cwd'>{
  if(deps.platform==='win32'){
    if(configured?.length){
      const custom=detectTerminal(deps,configured);
      if(!custom)throw new LaunchError('Le terminal indiqué dans editor.json est introuvable (.exe uniquement).','UNAVAILABLE');
      return {bin:custom.bin,argv:custom.wrap(cmd,paths.dir),ignoreExit:false};
    }
    const wt=findExecutable(['wt.exe'],deps);
    // wt découpe sur « ; » : on lance alors directement le programme dans une nouvelle console.
    if(wt&&!cmd.concat(paths.dir).some(part=>part.includes(';')))return {bin:wt,argv:['-w','new','nt','-d',paths.dir,...cmd],ignoreExit:false};
    return {bin:cmd[0],argv:cmd.slice(1),ignoreExit:false};
  }
  const terminal=detectTerminal(deps,configured);
  if(!terminal)throw new LaunchError('Aucun terminal graphique détecté. Utilise « Copier la commande » ou configure editor.json.','UNAVAILABLE');
  return {bin:terminal.bin,argv:terminal.wrap(cmd,paths.dir),ignoreExit:false};
}
export function buildLaunch(id:EditorId,paths:Paths,deps:LaunchDeps,load:ConfigLoad):LaunchSpec{
  const win=deps.platform==='win32';
  if(id==='folder'){
    if(!hasDisplay(deps))throw new LaunchError(NO_DISPLAY,'UNAVAILABLE');
    if(win){
      const system=deps.env.SystemRoot??deps.env.SYSTEMROOT;
      const bin=findExecutable(['explorer.exe'],deps,{absolute:system?[path.win32.join(system,'explorer.exe')]:[]});
      if(!bin)throw new LaunchError('explorer.exe introuvable.','NOT_FOUND');
      return {bin,argv:[paths.dir],cwd:paths.dir,ignoreExit:true};// explorer.exe sort avec 1 même en cas de succès
    }
    const opener=deps.platform==='darwin'?'open':'xdg-open';
    const bin=findExecutable([opener],deps);
    if(!bin)throw new LaunchError(`${opener} introuvable.`,'NOT_FOUND');
    return {bin,argv:[paths.dir],cwd:paths.dir,ignoreExit:false};
  }
  if(id==='custom'){
    const custom=load.config?.custom;
    if(!custom)throw new LaunchError(load.error??'Aucune commande personnalisée dans editor.json.','CONFIG');
    const [program,...rest]=custom.argv;
    const bin=resolveCustomBin(program,deps);
    if(!bin)throw new LaunchError('Programme de la commande personnalisée introuvable (chemin absolu ou nom dans le PATH).','NOT_FOUND');
    const argv=substitute(rest,paths);
    if(!custom.terminal)return {bin,argv,cwd:paths.dir,ignoreExit:false};
    if(!hasDisplay(deps))throw new LaunchError(NO_DISPLAY,'UNAVAILABLE');
    return {...terminalLaunch([bin,...argv],paths,deps,load.config?.terminal),cwd:paths.dir};
  }
  const preset=presetById(id);
  if(!preset)throw new LaunchError('Éditeur inconnu.','UNAVAILABLE');
  if(!hasDisplay(deps))throw new LaunchError(NO_DISPLAY,'UNAVAILABLE');
  const bin=resolvePreset(preset,deps);
  if(!bin)throw new LaunchError(`${preset.label} est introuvable sur cette machine.`,'NOT_FOUND');
  const args=preset.args(paths);
  if(preset.kind==='gui')return {bin,argv:args,cwd:paths.dir,ignoreExit:false};
  return {...terminalLaunch([bin,...args],paths,deps,load.config?.terminal),cwd:paths.dir};
}

export function launch(spec:LaunchSpec,deps:LaunchDeps):Promise<void>{
  return new Promise((resolve,reject)=>{
    let child:ChildProcess;
    try{
      child=deps.spawn(spec.bin,spec.argv,{shell:false,detached:true,stdio:'ignore',cwd:spec.cwd,env:sanitizeEnv(deps.env,deps.platform)});
    }catch(e:any){reject(new LaunchError(`Lancement impossible (${e?.code??'erreur'}).`,'SPAWN'));return;}
    let settled=false,timer:ReturnType<typeof setTimeout>|undefined;
    const ok=()=>{
      if(settled)return;settled=true;clearTimeout(timer);
      child.removeAllListeners('exit');child.on('error',()=>{});
      child.unref();resolve();
    };
    const fail=(error:LaunchError)=>{if(settled)return;settled=true;clearTimeout(timer);child.on('error',()=>{});reject(error);};
    child.once('error',(e:NodeJS.ErrnoException)=>fail(e.code==='ENOENT'?new LaunchError('Programme introuvable.','NOT_FOUND'):new LaunchError(`Lancement impossible (${e.code??'erreur'}).`,'SPAWN')));
    child.once('exit',(code,signal)=>{
      if(spec.ignoreExit||(code===0&&!signal))ok();
      else fail(new LaunchError(`Le programme s’est arrêté aussitôt (${signal??`code ${code}`}).`,'EXITED'));
    });
    child.once('spawn',()=>{timer=setTimeout(ok,deps.graceMs??1500);});
  });
}

// ---------------------------------------------------------------- limite de débit

export function createRateLimiter(now:()=>number=Date.now,options={minGapMs:2000,max:20,windowMs:10*60_000}){
  const hits:number[]=[];
  return {take():{ok:true}|{ok:false;retryAfterMs:number}{
    const t=now();
    while(hits.length&&t-hits[0]>=options.windowMs)hits.shift();
    const last=hits.at(-1);
    if(last!==undefined&&t-last<options.minGapMs)return {ok:false,retryAfterMs:options.minGapMs-(t-last)};
    if(hits.length>=options.max)return {ok:false,retryAfterMs:hits[0]+options.windowMs-t};
    hits.push(t);
    return {ok:true};
  }};
}
