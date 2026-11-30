import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import test from 'node:test';
import {
  LaunchError,buildLaunch,createRateLimiter,detectEditors,detectTerminal,findExecutable,launch,loadEditorConfig,parseEditorConfig,
  sanitizeEnv,substitute,type ConfigLoad,type ConfigStat,type EditorId,type LaunchDeps,
} from '../src/server/editor-launch.js';

const NONE:ConfigLoad={path:'/cfg/editor.json',config:null,error:null};
const PATHS={dir:'/home/u/ft_next_rendu/alice-012345/ft_putchar',file:'/home/u/ft_next_rendu/alice-012345/ft_putchar/ft_putchar.c'};
const WPATHS={dir:'C:\\Users\\u\\ft_next_rendu\\alice-012345\\ft_putchar',file:'C:\\Users\\u\\ft_next_rendu\\alice-012345\\ft_putchar\\ft_putchar.c'};

function linux(executables:string[],env:NodeJS.ProcessEnv={},over:Partial<LaunchDeps>={}):LaunchDeps{
  const set=new Set(executables);
  return {platform:'linux',env:{PATH:'/usr/bin',DISPLAY:':0',...env},home:'/home/u',isExecutable:f=>set.has(f),
    spawn:()=>{throw new Error('aucun vrai processus dans ces tests');},exists:f=>set.has(f),openConfig:()=>null,uid:1000,...over};
}
function windows(executables:string[],env:NodeJS.ProcessEnv={},over:Partial<LaunchDeps>={}):LaunchDeps{
  const set=new Set(executables.map(f=>f.toLowerCase()));
  return {platform:'win32',env:{PATH:'C:\\Windows\\System32;C:\\Tools',LOCALAPPDATA:'C:\\Users\\u\\AppData\\Local',ProgramFiles:'C:\\Program Files',SystemRoot:'C:\\Windows',...env},
    home:'C:\\Users\\u',isExecutable:f=>set.has(f.toLowerCase())&&/\.exe$/i.test(f),
    spawn:()=>{throw new Error('aucun vrai processus dans ces tests');},exists:f=>set.has(f.toLowerCase()),openConfig:()=>null,uid:null,...over};
}
const spec=(id:EditorId,deps:LaunchDeps,load=NONE,paths=PATHS)=>{const s=buildLaunch(id,paths,deps,load);return [s.bin,...s.argv];};

test('préréglages graphiques Linux : argv exact',()=>{
  const bins=['/usr/bin/code','/usr/bin/codium','/usr/bin/clion','/usr/bin/zeditor','/usr/bin/subl','/usr/bin/gvim'];
  const d=linux(bins);
  const table:[EditorId,string[]][]=[
    ['vscode',['/usr/bin/code',PATHS.dir,PATHS.file]],
    ['vscodium',['/usr/bin/codium',PATHS.dir,PATHS.file]],
    ['clion',['/usr/bin/clion',PATHS.dir]],
    ['zed',['/usr/bin/zeditor',PATHS.dir,PATHS.file]],
    ['sublime',['/usr/bin/subl',PATHS.dir,PATHS.file]],
    ['gvim',['/usr/bin/gvim','--cmd','set nomodeline','--cmd','autocmd BufReadPre * setlocal nomodeline','--',PATHS.file]],
  ];
  for(const [id,expected] of table)assert.deepEqual(spec(id,d),expected,id);
  assert.equal(buildLaunch('vscode',PATHS,d,NONE).cwd,PATHS.dir);
});

test('résolution des binaires sans which : PATH, ~/.local/bin, snap, flatpak, Toolbox ; PATH relatif ignoré',()=>{
  for(const found of ['/home/u/.local/bin/code','/snap/bin/code','/var/lib/flatpak/exports/bin/code','/home/u/.local/share/flatpak/exports/bin/code','/home/u/.local/share/JetBrains/Toolbox/scripts/code'])
    assert.equal(findExecutable(['code'],linux([found])),found);
  assert.equal(findExecutable(['code'],linux(['rel/code','./code'],{PATH:'rel:.:/usr/bin'})),null);
  assert.equal(spec('clion',linux(['/home/u/.local/share/JetBrains/Toolbox/scripts/clion']))[0],'/home/u/.local/share/JetBrains/Toolbox/scripts/clion');
  assert.equal(findExecutable(['zed','zeditor'],linux(['/usr/bin/zeditor'])),'/usr/bin/zeditor');
});

test('éditeurs de terminal Linux : nomodeline et conventions par terminal',()=>{
  const cmdNvim=['/usr/bin/nvim','--cmd','set nomodeline','--cmd','autocmd BufReadPre * setlocal nomodeline','--',PATHS.file];
  const table:[string,string[],NodeJS.ProcessEnv,string[]][]=[
    ['kitty',['kitty'],{},['/usr/bin/kitty',...cmdNvim]],
    ['foot',['foot'],{},['/usr/bin/foot',...cmdNvim]],
    ['alacritty',['alacritty'],{},['/usr/bin/alacritty','-e',...cmdNvim]],
    ['ghostty',['ghostty'],{},['/usr/bin/ghostty','-e',...cmdNvim]],
    ['konsole',['konsole'],{},['/usr/bin/konsole','-e',...cmdNvim]],
    ['tilix',['tilix'],{},['/usr/bin/tilix','-e',...cmdNvim]],
    ['xterm',['xterm'],{},['/usr/bin/xterm','-e',...cmdNvim]],
    ['wezterm',['wezterm'],{},['/usr/bin/wezterm','start','--cwd',PATHS.dir,'--',...cmdNvim]],
    ['gnome-terminal',['gnome-terminal'],{},['/usr/bin/gnome-terminal','--',...cmdNvim]],
    ['ptyxis',['ptyxis'],{},['/usr/bin/ptyxis','--',...cmdNvim]],
    ['xfce4-terminal',['xfce4-terminal'],{},['/usr/bin/xfce4-terminal','-x',...cmdNvim]],
    ['x-terminal-emulator',['x-terminal-emulator'],{},['/usr/bin/x-terminal-emulator','-e',...cmdNvim]],
    ['xdg-terminal-exec',['xdg-terminal-exec','kitty'],{},['/usr/bin/xdg-terminal-exec',...cmdNvim]],
    ['$TERMINAL',['st','kitty','xdg-terminal-exec'],{TERMINAL:'st'},['/usr/bin/st','-e',...cmdNvim]],
  ];
  for(const [name,terms,env,expected] of table)assert.deepEqual(spec('nvim',linux(['/usr/bin/nvim',...terms.map(t=>'/usr/bin/'+t)],env)),expected,name);
  const withTerm=linux(['/usr/bin/vim','/usr/bin/emacs','/usr/bin/kitty']);
  assert.deepEqual(spec('vim',withTerm),['/usr/bin/kitty','/usr/bin/vim','--cmd','set nomodeline','--cmd','autocmd BufReadPre * setlocal nomodeline','--',PATHS.file]);
  const emacs=spec('emacs',withTerm);
  assert.deepEqual(emacs.slice(0,3),['/usr/bin/kitty','/usr/bin/emacs','-nw']);
  assert.ok(emacs.includes('(setq enable-local-variables :none enable-local-eval nil)'));
});

test('ordre de détection du terminal',()=>{
  const order=['kitty','foot','alacritty','wezterm','gnome-terminal','xfce4-terminal','x-terminal-emulator'];
  const bins=(list:string[])=>list.map(t=>'/usr/bin/'+t);
  for(let i=0;i<order.length;i++)assert.equal(detectTerminal(linux(bins(order.slice(i))))?.bin,'/usr/bin/'+order[i],order[i]);
  assert.equal(detectTerminal(linux(bins(['xdg-terminal-exec','kitty'])))?.bin,'/usr/bin/xdg-terminal-exec');
  assert.equal(detectTerminal(linux(bins(['xterm','kitty']),{TERMINAL:'xterm'}))?.bin,'/usr/bin/xterm');
  assert.equal(detectTerminal(linux(['/usr/bin/kitty'],{TERMINAL:'inexistant'}))?.bin,'/usr/bin/kitty');
  assert.equal(detectTerminal(linux([],{TERMINAL:'a b'})),null);
  assert.equal(detectTerminal(linux(['/usr/bin/kitty'],{}),['/opt/term','--flag'])?.bin??null,null);
  const custom=detectTerminal(linux(['/opt/term','/usr/bin/kitty']),['/opt/term','--flag'])!;
  assert.deepEqual([custom.bin,...custom.wrap(['vim','x'],'/d')],['/opt/term','--flag','vim','x']);
});

test('Linux sans DISPLAY ni WAYLAND_DISPLAY : tout est indisponible',()=>{
  const d=linux(['/usr/bin/code','/usr/bin/nvim','/usr/bin/kitty','/usr/bin/xdg-open'],{DISPLAY:undefined});
  for(const id of ['vscode','nvim','folder'] as const)assert.throws(()=>spec(id,d),(e:any)=>e instanceof LaunchError&&e.code==='UNAVAILABLE',id);
  const infos=detectEditors(d,NONE);
  assert.ok(infos.every(i=>!i.available));
  assert.match(infos.find(i=>i.id==='vscode')!.reason!,/graphique/);
  assert.equal(spec('vscode',linux(['/usr/bin/code'],{DISPLAY:undefined,WAYLAND_DISPLAY:'wayland-0'}))[0],'/usr/bin/code');
});

test('introuvable ou sans terminal : erreur claire',()=>{
  assert.throws(()=>spec('vscode',linux([])),(e:any)=>e.code==='NOT_FOUND');
  assert.throws(()=>spec('nvim',linux(['/usr/bin/nvim'])),(e:any)=>e.code==='UNAVAILABLE'&&/terminal/.test(e.message));
  const infos=detectEditors(linux(['/usr/bin/nvim','/usr/bin/code']),NONE);
  assert.deepEqual(infos.filter(i=>i.available).map(i=>i.id),['vscode','folder']);
  assert.match(infos.find(i=>i.id==='nvim')!.reason!,/terminal/);
  assert.equal(infos.find(i=>i.id==='clion')!.reason,'Introuvable sur cette machine.');
});

test('dossier : xdg-open sous Linux, explorer.exe sous Windows (sortie non nulle ignorée)',()=>{
  const l=buildLaunch('folder',PATHS,linux(['/usr/bin/xdg-open']),NONE);
  assert.deepEqual([l.bin,l.argv,l.ignoreExit],['/usr/bin/xdg-open',[PATHS.dir],false]);
  const w=buildLaunch('folder',WPATHS,windows(['C:\\Windows\\explorer.exe']),NONE);
  assert.deepEqual([w.bin,w.argv,w.ignoreExit],['C:\\Windows\\explorer.exe',[WPATHS.dir],true]);
  assert.throws(()=>spec('folder',linux([])),(e:any)=>e.code==='NOT_FOUND');
});

test('Windows : .exe uniquement, Code.exe à côté de bin\\code.cmd, emplacements usuels',()=>{
  const cmdOnly=windows(['C:\\Tools\\code.cmd']);
  assert.throws(()=>spec('vscode',cmdOnly,NONE,WPATHS),(e:any)=>e.code==='NOT_FOUND');
  const viaBin=windows(['C:\\VSC\\Code.exe','C:\\VSC\\bin\\code.cmd'],{PATH:'C:\\VSC\\bin;C:\\Windows'});
  const noLauncher=windows(['C:\\VSC\\Code.exe'],{PATH:'C:\\VSC\\bin;C:\\Windows'});
  assert.throws(()=>spec('vscode',noLauncher,NONE,WPATHS),(e:any)=>e.code==='NOT_FOUND');
  assert.deepEqual(spec('vscode',viaBin,NONE,WPATHS),['C:\\VSC\\Code.exe',WPATHS.dir,WPATHS.file]);
  const installed=windows(['C:\\Users\\u\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe']);
  assert.equal(spec('vscode',installed,NONE,WPATHS)[0],'C:\\Users\\u\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe');
  assert.equal(spec('sublime',windows(['C:\\Program Files\\Sublime Text\\subl.exe']),NONE,WPATHS)[0],'C:\\Program Files\\Sublime Text\\subl.exe');
});

test('Windows : terminal via wt.exe, repli direct si le chemin contient « ; »',()=>{
  const d=windows(['C:\\Tools\\nvim.exe','C:\\Windows\\System32\\wt.exe']);
  assert.deepEqual(spec('nvim',d,NONE,WPATHS),['C:\\Windows\\System32\\wt.exe','-w','new','nt','-d',WPATHS.dir,'C:\\Tools\\nvim.exe','--cmd','set nomodeline','--cmd','autocmd BufReadPre * setlocal nomodeline','--',WPATHS.file]);
  const semicolon={dir:'C:\\a;b\\ft_putchar',file:'C:\\a;b\\ft_putchar\\ft_putchar.c'};
  assert.deepEqual(spec('nvim',d,NONE,semicolon),['C:\\Tools\\nvim.exe','--cmd','set nomodeline','--cmd','autocmd BufReadPre * setlocal nomodeline','--',semicolon.file]);
  assert.deepEqual(spec('nvim',windows(['C:\\Tools\\nvim.exe']),NONE,WPATHS)[0],'C:\\Tools\\nvim.exe');
  assert.throws(()=>spec('vim',windows(['C:\\Tools\\vim.cmd']),NONE,WPATHS),(e:any)=>e.code==='NOT_FOUND');
  assert.ok(detectEditors(windows(['C:\\Tools\\nvim.exe']),NONE).find(i=>i.id==='nvim')!.available);
});

test('sanitizeEnv retire FT_NEXT_*, NODE_OPTIONS, NODE_PATH et ELECTRON_RUN_AS_NODE',()=>{
  const env={PATH:'/usr/bin',HOME:'/home/u',FT_NEXT_PORT:'1',FT_NEXT_ANY:'x',NODE_OPTIONS:'--require x',NODE_PATH:'/x',ELECTRON_RUN_AS_NODE:'1',NEXT_PORT:'2',DISPLAY:':0'};
  assert.deepEqual(sanitizeEnv({...env,ELECTRON_OZONE_PLATFORM_HINT:'x',VSCODE_IPC_HOOK:'x',npm_config_cache:'x',NPM_TOKEN:'x'},'linux'),{PATH:'/usr/bin',HOME:'/home/u',DISPLAY:':0'});
  assert.deepEqual(sanitizeEnv({Path:'C:\\x',ft_next_secret:'1',Node_Options:'x',electron_run_as_node:'1',TEMP:'C:\\t'},'win32'),{Path:'C:\\x',TEMP:'C:\\t'});
});

const stat=(over:Partial<ConfigStat>={}):ConfigStat=>({isFile:true,uid:1000,mode:0o100600,size:100,...over});
const CONFIG='{"version":1,"custom":{"label":"Mon éditeur","argv":["/opt/ed","--goto","{file}:{line}","{dir}"],"terminal":false},"terminal":{"argv":["/opt/term","-e"]}}';

test('editor.json : propriétaire, mode, taille, JSON, limites',()=>{
  let closed=0;
  const load=(st:ConfigStat|null,raw=CONFIG,platform:'linux'|'win32'=platform0,parent:{uid:number;mode:number}|null={uid:1000,mode:0o40700})=>loadEditorConfig('/cfg/editor.json',linux([],{},{openConfig:()=>st?{stat:st,parent,read:()=>raw,close:()=>{closed++;}}:null,platform,uid:platform==='win32'?null:1000}));
  const platform0='linux' as const;
  assert.deepEqual(load(null),{path:'/cfg/editor.json',config:null,error:null});
  const good=load(stat());
  assert.equal(good.error,null);
  assert.deepEqual(good.config,{custom:{label:'Mon éditeur',argv:['/opt/ed','--goto','{file}:{line}','{dir}'],terminal:false},terminal:['/opt/term','-e']});
  assert.match(load(stat({uid:0}),CONFIG).error!,/appartenir/);
  assert.match(load(stat({mode:0o100664})).error!,/autres comptes/);
  assert.match(load(stat({mode:0o100602})).error!,/autres comptes/);
  assert.equal(load(stat({mode:0o100644})).error,null);
  assert.match(load(stat(),CONFIG,'linux',{uid:0,mode:0o40755}).error!,/dossier de editor\.json/);
  assert.match(load(stat(),CONFIG,'linux',{uid:1000,mode:0o40777}).error!,/dossier de editor\.json/);
  assert.equal(load(stat(),CONFIG,'linux',null).error,null);
  assert.ok(closed>0,'descripteur refermé');
  assert.match(load(stat({isFile:false})).error!,/régulier/);
  assert.match(load(stat({size:70000})).error!,/volumineux/);
  assert.match(load(stat(),'{pas du json').error!,/JSON/);
  assert.match(load(stat(),'{"version":2}').error!,/version/);
  assert.match(load(stat(),'{"version":1,"custom":{"argv":"vim {file}"}}').error!,/tableau/);
  assert.match(load(stat(),'{"version":1,"custom":{"argv":[]}}').error!,/tableau non vide/);
  assert.match(load(stat(),JSON.stringify({version:1,custom:{argv:Array(33).fill('a')}})).error!,/32/);
  assert.match(load(stat(),JSON.stringify({version:1,custom:{argv:['a','x'.repeat(1025)]}})).error!,/1024/);
  assert.match(load(stat(),JSON.stringify({version:1,custom:{argv:Array(17).fill('x'.repeat(1000))}})).error!,/trop long/);
  assert.match(load(stat(),'{"version":1,"custom":{"argv":["a",1]}}').error!,/chaîne/);
  assert.match(load(stat(),'{"version":1,"custom":{"argv":[""]}}').error!,/vide/);
  // Windows : pas de contrôle de propriétaire, mais .bat/.cmd/.ps1 refusés
  assert.equal(load(stat({uid:0,mode:0o100666}),CONFIG,'win32').error,null);
  for(const bad of ['C:\\x\\ed.bat','ed.CMD','C:\\x\\run.ps1'])
    assert.match(load(stat(),JSON.stringify({version:1,custom:{argv:[bad]}}),'win32').error!,/\.bat/,bad);
  assert.doesNotThrow(()=>parseEditorConfig('{"version":1,"custom":{"argv":["C:\\\\x\\\\ed.exe"]}}','win32'));
});

test('commande personnalisée : placeholders dans les éléments, sans shell, programme résolu',()=>{
  const load:ConfigLoad={path:'x',error:null,config:{custom:{label:'Mon éditeur',argv:['/opt/ed','--goto','{file}:{line}','{dir}','--sans-interpretation; rm -rf {dir}'],terminal:false}}};
  assert.deepEqual(spec('custom',linux(['/opt/ed']),load),['/opt/ed','--goto',`${PATHS.file}:1`,PATHS.dir,`--sans-interpretation; rm -rf ${PATHS.dir}`]);
  assert.throws(()=>spec('custom',linux([]),load),(e:any)=>e.code==='NOT_FOUND');
  assert.throws(()=>spec('custom',linux([]),NONE),(e:any)=>e.code==='CONFIG');
  const byName:ConfigLoad={path:'x',error:null,config:{custom:{label:'n',argv:['monedit','{file}'],terminal:false}}};
  assert.deepEqual(spec('custom',linux(['/usr/bin/monedit']),byName),['/usr/bin/monedit',PATHS.file]);
  const relative:ConfigLoad={path:'x',error:null,config:{custom:{label:'n',argv:['bin/ed','{file}'],terminal:false}}};
  assert.throws(()=>spec('custom',linux(['/usr/bin/bin/ed']),relative),(e:any)=>e.code==='NOT_FOUND');
  const term:ConfigLoad={path:'x',error:null,config:{custom:{label:'n',argv:['/usr/bin/ed','{file}'],terminal:true},terminal:['/opt/myterm','--run']}};
  assert.deepEqual(spec('custom',linux(['/usr/bin/ed','/opt/myterm']),term),['/opt/myterm','--run','/usr/bin/ed',PATHS.file]);
  assert.deepEqual(substitute(['{file}{file}','{{dir}}','{unknown}'],{file:'F{dir}',dir:'D'}),['F{dir}F{dir}','{D}','{unknown}']);
  const infos=detectEditors(linux(['/opt/ed']),load);
  assert.deepEqual(infos.find(i=>i.id==='custom'),{id:'custom',label:'Mon éditeur',kind:'custom',available:true});
  assert.equal(detectEditors(linux([]),{path:'x',config:null,error:'editor.json est trop volumineux.'}).find(i=>i.id==='custom')!.reason,'editor.json est trop volumineux.');
});

class FakeChild extends EventEmitter{unrefd=false;unref(){this.unrefd=true;}}
function fakeSpawn(script:(child:FakeChild)=>void){
  const calls:{bin:string;argv:string[];options:any}[]=[];
  const child=new FakeChild();
  const spawn=((bin:string,argv:string[],options:any)=>{calls.push({bin,argv,options});setImmediate(()=>script(child));return child;}) as unknown as LaunchDeps['spawn'];
  return {spawn,calls,child};
}
const SPEC={bin:'/usr/bin/code',argv:['/d','/d/f.c'],cwd:'/d',ignoreExit:false};

test('lancement : options de spawn, env nettoyé, unref après la fenêtre de 1,5 s',async()=>{
  const fake=fakeSpawn(c=>c.emit('spawn'));
  const deps=linux([],{FT_NEXT_PORT:'1',ELECTRON_RUN_AS_NODE:'1',NODE_OPTIONS:'x',HOME:'/home/u'},{spawn:fake.spawn,graceMs:10});
  await launch(SPEC,deps);
  assert.equal(fake.calls.length,1);
  const {bin,argv,options}=fake.calls[0];
  assert.deepEqual([bin,argv],[SPEC.bin,SPEC.argv]);
  assert.equal(options.shell,false);assert.equal(options.detached,true);assert.equal(options.stdio,'ignore');assert.equal(options.cwd,'/d');
  assert.deepEqual(Object.keys(options.env).sort(),['DISPLAY','HOME','PATH']);
  assert.equal(fake.child.unrefd,true);
});

test('lancement : ENOENT, sortie en erreur rapide, sortie 0, explorer.exe',async()=>{
  const enoent=fakeSpawn(c=>c.emit('error',Object.assign(new Error('spawn x ENOENT'),{code:'ENOENT'})));
  await assert.rejects(launch(SPEC,linux([],{},{spawn:enoent.spawn,graceMs:50})),(e:any)=>e instanceof LaunchError&&e.code==='NOT_FOUND'&&/introuvable/.test(e.message));
  const eacces=fakeSpawn(c=>c.emit('error',Object.assign(new Error('x'),{code:'EACCES'})));
  await assert.rejects(launch(SPEC,linux([],{},{spawn:eacces.spawn,graceMs:50})),(e:any)=>e.code==='SPAWN');
  const crash=fakeSpawn(c=>{c.emit('spawn');setImmediate(()=>c.emit('exit',2,null));});
  await assert.rejects(launch(SPEC,linux([],{},{spawn:crash.spawn,graceMs:200})),(e:any)=>e.code==='EXITED'&&/code 2/.test(e.message));
  assert.equal(crash.child.unrefd,false);
  const quick=fakeSpawn(c=>{c.emit('spawn');setImmediate(()=>c.emit('exit',0,null));});
  const started=Date.now();
  await launch(SPEC,linux([],{},{spawn:quick.spawn,graceMs:5000}));
  assert.ok(Date.now()-started<1000);
  assert.equal(quick.child.unrefd,true);
  const explorer=fakeSpawn(c=>{c.emit('spawn');setImmediate(()=>c.emit('exit',1,null));});
  await launch({...SPEC,ignoreExit:true},linux([],{},{spawn:explorer.spawn,graceMs:200}));
  const throwing=linux([],{},{spawn:()=>{throw Object.assign(new Error('x'),{code:'EINVAL'});}});
  await assert.rejects(launch(SPEC,throwing),(e:any)=>e.code==='SPAWN');
});

test('limite de débit : 1 lancement / 2 s et 20 / 10 min',()=>{
  let now=1_000_000;
  const limiter=createRateLimiter(()=>now);
  assert.deepEqual(limiter.take(),{ok:true});
  now+=1999;
  assert.deepEqual(limiter.take(),{ok:false,retryAfterMs:1});
  now+=1;
  assert.deepEqual(limiter.take(),{ok:true});
  for(let i=0;i<18;i++){now+=2000;assert.deepEqual(limiter.take(),{ok:true},String(i));}
  now+=2000;
  const blocked=limiter.take();
  assert.ok(!blocked.ok&&blocked.retryAfterMs>0);
  now+=10*60_000;
  assert.deepEqual(limiter.take(),{ok:true});
});

test('Windows : terminal.argv d’editor.json est pris en compte (.exe uniquement)',()=>{
  const load:ConfigLoad={path:'x',error:null,config:{terminal:['C:\\Tools\\myterm.exe','/run']}};
  const d=windows(['C:\\Tools\\nvim.exe','C:\\Tools\\myterm.exe','C:\\Windows\\System32\\wt.exe']);
  assert.deepEqual(spec('nvim',d,load,WPATHS).slice(0,3),['C:\\Tools\\myterm.exe','/run','C:\\Tools\\nvim.exe']);
  const missing:ConfigLoad={path:'x',error:null,config:{terminal:['C:\\Tools\\absent.exe']}};
  assert.throws(()=>spec('nvim',d,missing,WPATHS),(e:any)=>e.code==='UNAVAILABLE');
});

test('macOS : outils des bundles .app (système puis ~/Applications) et Homebrew',()=>{
  const mac=(executables:string[]):LaunchDeps=>{const set=new Set(executables);
    return {platform:'darwin',env:{PATH:'/usr/bin:/bin'},home:'/Users/u',isExecutable:f=>set.has(f),
      spawn:()=>{throw new Error('aucun vrai processus dans ces tests');},exists:f=>set.has(f),openConfig:()=>null,uid:501};};
  const d=mac(['/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code','/Users/u/Applications/Zed.app/Contents/MacOS/cli',
    '/opt/homebrew/bin/nvim','/opt/homebrew/bin/kitty']);
  assert.deepEqual(spec('vscode',d),['/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code',PATHS.dir,PATHS.file]);
  assert.deepEqual(spec('zed',d),['/Users/u/Applications/Zed.app/Contents/MacOS/cli',PATHS.dir,PATHS.file]);
  assert.equal(spec('nvim',d)[0],'/opt/homebrew/bin/kitty');
  const available=Object.fromEntries(detectEditors(d,NONE).map(e=>[e.id,e.available]));
  assert.equal(available.vscode,true);assert.equal(available.sublime,false);assert.equal(available.nvim,true);
});
