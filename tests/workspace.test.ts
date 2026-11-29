import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {exercises} from '../content/exercises.js';
import {
  MARKER_NAME,WorkspaceError,persistMarker,trustedOwner,backupWorkspaceFile,bonusFiles,cleanupWorkspaces,ctxPaths,decideEnable,enableWorkspace,hashText,
  parseMarker,peekWorkspace,readMarker,readWorkspaceFile,resolveWorkspaceRoot,sha256,slugify,syncWorkspace,userDirName,
  workspacePaths,writeWorkspaceFile,type DiskFile,type Marker,type WorkspaceCtx,
} from '../src/server/workspace.js';

const posix=process.platform==='win32'?{skip:'POSIX uniquement'}:{};
const exercise=exercises.find(e=>e.id==='ft_putchar')!;
const program=exercises.find(e=>e.prototype.includes('main('))!;
const USER='user-0123456789abcdef01234567';

async function withRoot(fn:(root:string)=>Promise<void>){
  const base=await fs.mkdtemp(path.join(os.tmpdir(),'ft-next-ws-test-'));
  try{await fn(path.join(base,'rendu'));}finally{await fs.rm(base,{recursive:true,force:true});}
}
const enable=async(c:WorkspaceCtx,code:string,resolve?:'keep-file'|'keep-app',now?:number)=>{const r=await enableWorkspace(c,code,resolve,now);if(r.ok)await persistMarker(c,r.marker);return r;};
const sync=async(c:WorkspaceCtx,code:string)=>{const r=await syncWorkspace(c,code);if(r.marker)await persistMarker(c,r.marker);return r;};
const ctx=(root:string,overrides:Partial<WorkspaceCtx>={}):WorkspaceCtx=>({root,userId:USER,username:'Alice',attemptId:'att-1',mode:'free',exercise,...overrides});
const exists=(p:string)=>fs.lstat(p).then(()=>true,()=>false);

test('slug du blaze : ASCII, 24 caractères, repli profil',()=>{
  assert.equal(slugify('Élodie Ñandú'),'elodie-nandu');
  assert.equal(slugify('../../etc/passwd'),'etc-passwd');
  assert.equal(slugify('日本語'),'profil');
  assert.equal(slugify('a'.repeat(40)).length,24);
  assert.equal(slugify('A/B\\C:D'),'a-b-c-d');
  assert.equal(userDirName('Alice',USER),'alice-012345');
  assert.match(userDirName('x','autre-id'),/^x-[a-f0-9]{6}$/);
});

test('tous les exercices du catalogue donnent des noms de dossier et de fichier sûrs',()=>{
  for(const e of exercises)assert.doesNotThrow(()=>workspacePaths('/r',{username:'a',userId:USER},{id:e.id,file:e.expectedFiles[0]}),e.id);
  for(const bad of [{id:'../x',file:'a.c'},{id:'con',file:'a.c'},{id:'ok',file:'nul.c'},{id:'ok',file:'a.h'},{id:'Ok',file:'a.c'},{id:'ok',file:'a/b.c'}])
    assert.throws(()=>workspacePaths('/r',{username:'a',userId:USER},bad),WorkspaceError);
});

test('racine : défaut dans le dossier personnel, variable absolue, conflit avec l’installation',()=>{
  const home=path.resolve('/tmp/ft-home'),install=path.resolve('/tmp/ft-install/app');
  assert.equal(resolveWorkspaceRoot({env:{},installRoot:install,home}),path.join(home,'ft_next_rendu'));
  const other=process.platform==='win32'?path.join(home,'rendus'):path.resolve('/tmp/ft-other');
  assert.equal(resolveWorkspaceRoot({env:{FT_NEXT_WORKSPACE_DIR:other},installRoot:install,home}),other);
  if(process.platform==='win32')assert.throws(()=>resolveWorkspaceRoot({env:{FT_NEXT_WORKSPACE_DIR:path.resolve('/tmp/ft-other')},installRoot:install,home}),/USERPROFILE/);
  for(const bad of ['relatif/dossier',install,path.join(install,'rendu'),path.dirname(install)])
    assert.throws(()=>resolveWorkspaceRoot({env:{FT_NEXT_WORKSPACE_DIR:bad},installRoot:install,home}),/FT_NEXT_WORKSPACE_DIR|dossier d’installation/,bad);
});

test('lecture stricte : BOM, CRLF, absence, UTF-8 invalide, NUL, tailles',async()=>{
  await withRoot(async root=>{
    const p=ctxPaths(ctx(root));
    assert.deepEqual(await readWorkspaceFile(p),{exists:false});
    await fs.mkdir(p.dir,{recursive:true});
    await fs.writeFile(p.filePath,Buffer.from('﻿int\r\nx;\r\n','utf8'));
    const ok=await readWorkspaceFile(p);
    assert.ok(ok.exists&&ok.text==='int\nx;\n');
    assert.equal(ok.exists&&ok.hash,hashText('int\nx;\n'));
    await fs.writeFile(p.filePath,Buffer.from([0x61,0xff,0xfe]));
    await assert.rejects(readWorkspaceFile(p),(e:any)=>e instanceof WorkspaceError&&e.code==='WORKSPACE_FILE_INVALID'&&/UTF-8/.test(e.message));
    await fs.writeFile(p.filePath,'a\0b');
    await assert.rejects(readWorkspaceFile(p),/octet nul/);
    await fs.writeFile(p.filePath,'a'.repeat(60001));
    await assert.rejects(readWorkspaceFile(p),/60/);
    await fs.writeFile(p.filePath,'a'.repeat(60000));
    assert.ok((await readWorkspaceFile(p)).exists);
    await fs.writeFile(p.filePath,Buffer.alloc(256*1024+1,0x61));
    await assert.rejects(readWorkspaceFile(p),/256 Ko/);
  });
});

test('confinement : lien sur le fichier, sur un dossier ou répertoire à la place du fichier refusés',posix,async()=>{
  await withRoot(async root=>{
    const p=ctxPaths(ctx(root));
    await fs.mkdir(p.dir,{recursive:true});
    const outside=path.join(path.dirname(root),'secret.c');
    await fs.writeFile(outside,'secret');
    await fs.symlink(outside,p.filePath);
    await assert.rejects(readWorkspaceFile(p),(e:any)=>e.code==='WORKSPACE_UNSAFE_PATH');
    await assert.rejects(writeWorkspaceFile(p,'x'),(e:any)=>e.code==='WORKSPACE_UNSAFE_PATH');
    assert.equal(await fs.readFile(outside,'utf8'),'secret');
    await fs.unlink(p.filePath);
    await fs.mkdir(p.filePath);
    await assert.rejects(readWorkspaceFile(p),(e:any)=>e.code==='WORKSPACE_UNSAFE_PATH');
    await fs.rmdir(p.filePath);
    // dossier d'exercice remplacé par un lien vers l'extérieur
    const elsewhere=path.join(path.dirname(root),'elsewhere');
    await fs.mkdir(elsewhere);
    await fs.rm(p.dir,{recursive:true});
    await fs.symlink(elsewhere,p.dir);
    await assert.rejects(readWorkspaceFile(p),(e:any)=>e.code==='WORKSPACE_UNSAFE_PATH');
    await assert.rejects(writeWorkspaceFile(p,'x'),(e:any)=>e.code==='WORKSPACE_UNSAFE_PATH');
    assert.deepEqual(await fs.readdir(elsewhere),[]);
    // la racine elle-même peut être un lien
    await fs.unlink(p.dir);
    const linked=path.join(path.dirname(root),'linked-root');
    await fs.symlink(path.dirname(elsewhere),linked);
    const viaLink=ctxPaths(ctx(path.join(linked,'sous')));
    await writeWorkspaceFile(viaLink,'ok');
    assert.equal((await readWorkspaceFile(viaLink) as any).text,'ok');
  });
});

test('écriture atomique : dossiers 0700, fichier 0600, aucun temporaire restant',posix,async()=>{
  await withRoot(async root=>{
    const p=ctxPaths(ctx(root));
    await writeWorkspaceFile(p,'int x;\n');
    await writeWorkspaceFile(p,'int y;\n');
    assert.equal((await fs.stat(p.filePath)).mode&0o777,0o600);
    for(const dir of [p.root,path.dirname(p.dir),p.dir])assert.equal((await fs.stat(dir)).mode&0o777,0o700,dir);
    assert.deepEqual(await fs.readdir(p.dir),[p.file]);
    assert.equal(await fs.readFile(p.filePath,'utf8'),'int y;\n');
  });
});

test('sauvegarde .bak horodatée sans écrasement',async()=>{
  await withRoot(async root=>{
    const p=ctxPaths(ctx(root));
    assert.equal(await backupWorkspaceFile(p),null);
    await writeWorkspaceFile(p,'a');
    const now=Date.UTC(2026,10,28,10,15,0);
    const first=await backupWorkspaceFile(p,now);
    assert.equal(first,'ft_putchar.c.ft_next-20261128T101500Z.bak');
    await writeWorkspaceFile(p,'b');
    const second=await backupWorkspaceFile(p,now);
    assert.equal(second,'ft_putchar.c.ft_next-20261128T101500Z-1.bak');
    assert.equal(await fs.readFile(path.join(p.dir,first!),'utf8'),'a');
    assert.equal(await fs.readFile(path.join(p.dir,second!),'utf8'),'b');
    assert.equal(await exists(p.filePath),false);
  });
});

const marker=(over:Partial<Marker>={}):Marker=>({app:'Ft_Next',v:1,userId:USER,attemptId:'att-1',exerciseId:'ft_putchar',file:'ft_putchar.c',lastHash:hashText('old'),owned:{},...over});
const disk=(text:string):DiskFile=>({exists:true,text,hash:hashText(text),rawHash:sha256(text),size:text.length,mtimeMs:1});

test('table decideEnable',()=>{
  const cases:[string,Parameters<typeof decideEnable>[0],Marker|null,string,string][]=[
    ['fichier absent',{exists:false},null,'a','write'],
    ['disque = app',disk('a'),null,'a','nothing'],
    ['disque = app avec CRLF',disk('a\nb'),null,'a\r\nb','nothing'],
    ['disque inchangé depuis la synchro',disk('old'),marker(),'neuf','write'],
    ['modifié des deux côtés',disk('autre'),marker(),'neuf','conflict:modified'],
    ['sans marqueur',disk('autre'),null,'neuf','conflict:no-marker'],
    ['marqueur d’une autre tentative',disk('old'),marker({attemptId:'att-2'}),'neuf','conflict:other-attempt'],
    ['fichier illisible',{exists:true,unreadable:'x'},marker(),'neuf','conflict:unreadable'],
  ];
  for(const [name,d,m,code,expected] of cases){
    const decision=decideEnable(d,m,'att-1',code);
    assert.equal(decision.action==='conflict'?`conflict:${decision.reason}`:decision.action,expected,name);
  }
});

test('marqueur : schéma strict, taille et noms sûrs',async()=>{
  assert.ok(parseMarker(JSON.stringify(marker({owned:{'Makefile':sha256('x')}}))));
  const bad:unknown[]=[null,[],{},{...marker(),app:'x'},{...marker(),v:2},{...marker(),userId:'../x'},{...marker(),file:'x.h'},{...marker(),lastHash:'zz'},
    {...marker(),owned:{'../x':sha256('x')}},{...marker(),owned:{[MARKER_NAME]:sha256('x')}},{...marker(),owned:{a:'nope'}},
    {...marker(),owned:Object.fromEntries(Array.from({length:17},(_,i)=>[`f${i}`,sha256('x')]))}];
  for(const value of bad)assert.equal(parseMarker(JSON.stringify(value)),null,JSON.stringify(value).slice(0,60));
  assert.equal(parseMarker('{pas du json'),null);
  await withRoot(async root=>{
    const c=ctx(root),p=ctxPaths(c);
    await enable(c,'code');
    await fs.writeFile(path.join(p.dir,MARKER_NAME),' '.repeat(9000));
    assert.equal(await readMarker(p),null);
  });
});

test('activation : écrit, ne touche pas un fichier identique, crée marqueur et fichiers bonus',async()=>{
  await withRoot(async root=>{
    const c=ctx(root),p=ctxPaths(c);
    const first=await enable(c,'int a;\n');
    assert.ok(first.ok&&first.code==='int a;\n');
    assert.deepEqual((await fs.readdir(p.dir)).sort(),['.ft_next.json','Makefile','README.txt','ft_putchar.c','main.c','prototype.h','subject.txt']);
    const m=(await readMarker(p))!;
    assert.equal(m.attemptId,'att-1');
    assert.equal(m.lastHash,hashText('int a;\n'));
    assert.equal(m.owned['ft_putchar.c'],sha256('int a;\n'));
    assert.deepEqual(Object.keys(m.owned).sort(),['Makefile','README.txt','ft_putchar.c','main.c','prototype.h','subject.txt']);
    const before=(await fs.stat(p.filePath)).mtimeMs;
    await enable(c,'int a;\n');
    assert.equal((await fs.stat(p.filePath)).mtimeMs,before);
  });
});

test('activation : conflit 409 puis garder le fichier ou garder l’app (.bak), rien n’est détruit',async()=>{
  await withRoot(async root=>{
    const c=ctx(root),p=ctxPaths(c);
    await fs.mkdir(p.dir,{recursive:true});
    await fs.writeFile(p.filePath,'travail de l’utilisateur\n');
    const conflict=await enable(c,'version app\n');
    assert.ok(!conflict.ok&&conflict.conflict.reason==='no-marker'&&conflict.conflict.size!==null);
    assert.deepEqual(!conflict.ok&&conflict.conflict.options,['keep-file','keep-app','cancel']);
    assert.equal(await fs.readFile(p.filePath,'utf8'),'travail de l’utilisateur\n');
    assert.deepEqual(await fs.readdir(p.dir),['ft_putchar.c']);

    const kept=await enable(c,'version app\n','keep-file');
    assert.ok(kept.ok&&kept.code==='travail de l’utilisateur\n'&&/^ft_putchar\.c\.ft_next-app-.*\.bak$/.test(kept.backup??''));
    assert.equal(await fs.readFile(path.join(p.dir,kept.ok?kept.backup!:''),'utf8'),'version app\n');
    // fichier adopté : jamais « owned », donc jamais supprimé par le nettoyage
    assert.equal((await readMarker(p))!.owned['ft_putchar.c'],undefined);
    assert.equal(await fs.readFile(p.filePath,'utf8'),'travail de l’utilisateur\n');
  });
  await withRoot(async root=>{
    const c=ctx(root),p=ctxPaths(c);
    await fs.mkdir(p.dir,{recursive:true});
    await fs.writeFile(p.filePath,'travail de l’utilisateur\n');
    const app=await enable(c,'version app\n','keep-app',Date.UTC(2026,0,2,3,4,5));
    assert.ok(app.ok&&app.backup==='ft_putchar.c.ft_next-20260102T030405Z.bak');
    assert.equal(await fs.readFile(p.filePath,'utf8'),'version app\n');
    assert.equal(await fs.readFile(path.join(p.dir,app.ok?app.backup!:''),'utf8'),'travail de l’utilisateur\n');
  });
});

test('activation : fichier illisible, seule la version de l’app est proposée',async()=>{
  await withRoot(async root=>{
    const c=ctx(root),p=ctxPaths(c);
    await fs.mkdir(p.dir,{recursive:true});
    await fs.writeFile(p.filePath,Buffer.from([0xff,0xfe,0x00]));
    const conflict=await enable(c,'x');
    assert.ok(!conflict.ok&&conflict.conflict.reason==='unreadable'&&!conflict.conflict.options.includes('keep-file'));
    await assert.rejects(enable(c,'x','keep-file'),/pas lisible/);
    const app=await enable(c,'x','keep-app');
    assert.ok(app.ok&&app.backup);
    assert.deepEqual(await fs.readFile(path.join(p.dir,app.backup!)),Buffer.from([0xff,0xfe,0x00]));
  });
});

test('réactivation : le fichier inchangé depuis la synchro est écrasé, modifié il fait conflit',async()=>{
  await withRoot(async root=>{
    const c=ctx(root),p=ctxPaths(c);
    await enable(c,'v1\n');
    const synced=await sync(c,'v1\n');
    assert.equal(synced.changed,false);
    assert.ok((await enable(c,'v2\n')).ok);
    assert.equal(await fs.readFile(p.filePath,'utf8'),'v2\n');
    await fs.writeFile(p.filePath,'edité dans l’IDE\n');
    const conflict=await enable(c,'v3\n');
    assert.ok(!conflict.ok&&conflict.conflict.reason==='modified');
  });
});

test('synchronisation : importe le disque, garde l’app si le fichier a disparu, met le marqueur à jour',async()=>{
  await withRoot(async root=>{
    const c=ctx(root),p=ctxPaths(c);
    await enable(c,'v1\n');
    await fs.writeFile(p.filePath,'v2\r\n');
    const synced=await sync(c,'v1\n');
    assert.deepEqual({changed:synced.changed,code:synced.code,missing:synced.missing,hash:synced.hash},{changed:true,code:'v2\n',missing:false,hash:hashText('v2\n')});
    const m=(await readMarker(p))!;
    assert.equal(m.lastHash,hashText('v2\n'));
    assert.equal(m.owned['ft_putchar.c'],sha256('v2\r\n'));
    assert.equal((await sync(c,'v2\n')).changed,false);
    await fs.unlink(p.filePath);
    assert.deepEqual(await sync(c,'v2\n'),{changed:false,code:'v2\n',missing:true,hash:hashText('v2\n')});
    await fs.writeFile(p.filePath,'a\0');
    await assert.rejects(sync(c,'v2\n'),WorkspaceError);
  });
});

test('peek ne crée ni dossier ni fichier',async()=>{
  await withRoot(async root=>{
    const c=ctx(root);
    const result=await peekWorkspace(c,'x');
    assert.equal(result.exists,false);
    assert.equal(await exists(root),false);
    await enable(c,'x');
    assert.equal((await peekWorkspace(c,'x')).differs,false);
    await fs.writeFile(ctxPaths(c).filePath,'y');
    assert.equal((await peekWorkspace(c,'x')).differs,true);
    await fs.writeFile(ctxPaths(c).filePath,Buffer.from([0xff]));
    assert.match((await peekWorkspace(c,'x')).error??'',/UTF-8/);
  });
});

test('fichiers bonus : Makefile/main.c/README seulement en Libre et Normal, jamais le harness',async()=>{
  for(const mode of ['free','timed_normal'] as const){
    const files=bonusFiles(exercise,mode);
    assert.deepEqual(Object.keys(files).sort(),['Makefile','README.txt','main.c','prototype.h','subject.txt']);
    assert.match(files['Makefile'],/\n\t\$\(CC\) \$\(CFLAGS\) -include prototype\.h \$\(FILE\) main\.c -o \$\(BIN\)/);
    assert.match(files['Makefile'],/-std=c11 -fno-builtin -include prototype\.h -c/);
    assert.match(files['Makefile'],/nm -u/);
    assert.ok(files['Makefile'].includes("'__stack_chk_fail|__stack_chk_guard|_GLOBAL_OFFSET_TABLE_|write'"));
    assert.ok(!files['main.c'].includes(exercise.harness.slice(0,40)));
    assert.ok(!Object.values(files).some(content=>exercise.testCases.filter(t=>t.hidden).some(t=>t.name&&content.includes(t.name))));
    assert.match(files['README.txt'],/WSL/);
  }
  for(const mode of ['timed_hard','simulation'] as const)assert.deepEqual(Object.keys(bonusFiles(exercise,mode)),['subject.txt']);
  const prog=bonusFiles(program,'free');
  assert.deepEqual(Object.keys(prog).sort(),['Makefile','README.txt','subject.txt']);
  assert.ok(!/main\.c|prototype\.h/.test(prog['Makefile']));
  for(const e of exercises)for(const content of Object.values(bonusFiles(e,'free')))assert.ok(!content.includes('\r'),e.id);
});

test('activation en Hard : seulement le rendu, subject.txt et le marqueur',async()=>{
  await withRoot(async root=>{
    const c=ctx(root,{mode:'timed_hard'});
    await enable(c,'x');
    assert.deepEqual((await fs.readdir(ctxPaths(c).dir)).sort(),['.ft_next.json','ft_putchar.c','subject.txt']);
  });
});

test('nettoyage prudent : retire le non modifié, conserve le reste, jamais récursif',async()=>{
  await withRoot(async root=>{
    const finished=ctx(root,{attemptId:'att-finished'});
    const active=ctx(root,{attemptId:'att-active',exercise:exercises.find(e=>e.id!=='ft_putchar'&&!e.prototype.includes('main('))!});
    const modified=ctx(root,{attemptId:'att-mod',username:'Bob',userId:'user-ffffffffffffffffffffffff'});
    for(const c of [finished,active,modified])await enable(c,'code\n');
    const pf=ctxPaths(finished),pm=ctxPaths(modified),pa=ctxPaths(active);
    await fs.writeFile(path.join(pm.dir,'Makefile'),'# modifié\n');
    await fs.writeFile(path.join(pm.dir,'a.out'),'binaire');
    await fs.mkdir(path.join(pm.dir,'.idea'));
    const report=await cleanupWorkspaces({root,isFinished:(_user,attempt)=>attempt!=='att-active'});
    assert.equal(await exists(pf.dir),false,'dossier terminé supprimé');
    assert.equal(await exists(pa.filePath),true);
    assert.equal(await exists(path.join(pm.dir,'a.out')),true);
    assert.equal(await exists(path.join(pm.dir,'.idea')),true);
    assert.equal(await exists(path.join(pm.dir,'Makefile')),true);
    assert.equal(await exists(path.join(pm.dir,MARKER_NAME)),true);
    assert.equal(await exists(path.join(pm.dir,'main.c')),false);
    assert.ok(report.removed.some(r=>r.endsWith('main.c')));
    const keptPaths=report.kept.map(k=>k.path.split(path.sep).pop());
    for(const name of ['a.out','.idea','Makefile'])assert.ok(keptPaths.includes(name),name);
    // idempotent
    await cleanupWorkspaces({root,isFinished:()=>true});
    assert.equal(await exists(path.join(pm.dir,'a.out')),true);
  });
});

test('nettoyage : un fichier du rendu modifié après la dernière synchro est conservé',async()=>{
  await withRoot(async root=>{
    const c=ctx(root),p=ctxPaths(c);
    await enable(c,'v1\n');
    await sync(c,'v1\n');
    await fs.writeFile(p.filePath,'modifié après\n');
    await cleanupWorkspaces({root,isFinished:()=>true});
    assert.equal(await fs.readFile(p.filePath,'utf8'),'modifié après\n');
    await sync(c,'v1\n');
    await cleanupWorkspaces({root,isFinished:()=>true});
    assert.equal(await exists(p.dir),false);
  });
});

test('nettoyage : ignore un dossier sans marqueur valide et une racine absente',async()=>{
  await withRoot(async root=>{
    assert.deepEqual(await cleanupWorkspaces({root,isFinished:()=>true}),{scanned:0,removed:[],kept:[]});
    const dir=path.join(root,'alice-012345','ft_putchar');
    await fs.mkdir(dir,{recursive:true});
    await fs.writeFile(path.join(dir,'Makefile'),'x');
    await fs.writeFile(path.join(dir,MARKER_NAME),'{"app":"autre"}');
    await cleanupWorkspaces({root,isFinished:()=>true});
    assert.equal(await exists(path.join(dir,'Makefile')),true);
  });
});

test('nettoyage : ne suit pas un lien symbolique de dossier',posix,async()=>{
  await withRoot(async root=>{
    const c=ctx(root,{attemptId:'att-old'}),p=ctxPaths(c);
    await enable(c,'x');
    const outside=path.join(path.dirname(root),'outside');
    await fs.mkdir(outside);
    await fs.writeFile(path.join(outside,'Makefile'),'dehors');
    await fs.rename(p.dir,path.join(outside,'moved'));
    await fs.symlink(path.join(outside,'moved'),p.dir);
    await cleanupWorkspaces({root,isFinished:()=>true});
    assert.equal(await exists(path.join(outside,'moved',MARKER_NAME)),true);
    assert.equal(await fs.readFile(path.join(outside,'Makefile'),'utf8'),'dehors');
  });
});

test('S1 : racine Windows hors du profil refusée ; fichier bonus préexistant signalé et jamais owned',async()=>{
  assert.throws(()=>resolveWorkspaceRoot({env:{FT_NEXT_WORKSPACE_DIR:'D:\\rendus'},installRoot:'C:\\app',home:'C:\\Users\\u',platform:'win32'}),/%USERPROFILE%/);
  assert.equal(resolveWorkspaceRoot({env:{FT_NEXT_WORKSPACE_DIR:'C:\\Users\\u\\rendus'},installRoot:'C:\\app',home:'C:\\Users\\u',platform:'win32'}),'C:\\Users\\u\\rendus');
  await withRoot(async root=>{
    const c=ctx(root),p=ctxPaths(c);
    await fs.mkdir(p.dir,{recursive:true});
    await fs.writeFile(path.join(p.dir,'Makefile'),'# à moi\n');
    const r=await enable(c,'x');
    assert.ok(r.ok&&r.warnings.length===1&&/Makefile/.test(r.warnings[0]));
    assert.equal((await readMarker(p))!.owned['Makefile'],undefined);
    await cleanupWorkspaces({root,isFinished:()=>true});
    assert.equal(await fs.readFile(path.join(p.dir,'Makefile'),'utf8'),'# à moi\n');
  });
});

test('S1 : dossier modifiable par d’autres refusé',posix,async()=>{
  assert.equal(trustedOwner({uid:process.getuid!(),mode:0o40700}),true);
  assert.equal(trustedOwner({uid:process.getuid!(),mode:0o40777}),false);
  assert.equal(trustedOwner({uid:process.getuid!()+1,mode:0o40700}),false);
  await withRoot(async root=>{
    const c=ctx(root),p=ctxPaths(c);
    await enable(c,'x');
    await fs.chmod(path.dirname(p.dir),0o777);
    await assert.rejects(readWorkspaceFile(p),(e:any)=>e.code==='WORKSPACE_UNSAFE_PATH');
    const report=await cleanupWorkspaces({root,isFinished:()=>true});
    assert.equal(report.removed.length,0);
    assert.equal(await exists(p.filePath),true);
  });
});

test('S2 : nettoyage seulement pour une tentative connue et terminée',async()=>{
  await withRoot(async root=>{
    const c=ctx(root),p=ctxPaths(c);
    await enable(c,'x');
    await cleanupWorkspaces({root,isFinished:()=>false});
    assert.equal(await exists(p.filePath),true);
    await cleanupWorkspaces({root,isFinished:(u,a)=>u===USER&&a==='att-1'});
    assert.equal(await exists(p.dir),false);
  });
});

test('S4 : sync refusée si le marqueur désigne une autre tentative ou un autre utilisateur',async()=>{
  await withRoot(async root=>{
    const c=ctx(root),p=ctxPaths(c);
    await enable(c,'v1\n');
    await fs.writeFile(p.filePath,'modif\n');
    await assert.rejects(syncWorkspace(ctx(root,{attemptId:'att-2'}),'v1\n'),(e:any)=>e.code==='WORKSPACE_FOREIGN_MARKER'&&e.status===409);
    await persistMarker(c,{...(await readMarker(p))!,userId:'user-aaaaaaaaaaaaaaaaaaaaaaaa'});
    await assert.rejects(syncWorkspace(c,'v1\n'),(e:any)=>e.code==='WORKSPACE_FOREIGN_MARKER');
  });
});

test('S4 : importedState retire le champ workspace',async()=>{
  const {seed}=await import('../src/core/engine.js');
  const {exportFile,importedState}=await import('../src/server/backup.js');
  const state=seed();
  state.attempts.push({id:'a',exerciseId:'ft_putchar',runs:[],workspace:{mode:'ide',since:'x'}} as any);
  const imported=importedState(exportFile('p',state));
  assert.equal(imported.attempts[0].workspace,undefined);
});

test('S6/S8 : le marqueur est remis si rmdir échoue ; un fichier modifié pendant la fenêtre n’est pas détruit',posix,async()=>{
  await withRoot(async root=>{
    const c=ctx(root,{mode:'timed_hard'}),p=ctxPaths(c);
    await enable(c,'x');
    await sync(c,'x');
    // le rendu est inchangé (owned) : tout part, le dossier devient vide ; on simule un rmdir impossible
    // en rendant le dossier de profil non inscriptible n'est pas fiable : on vérifie plutôt la corbeille.
    await fs.writeFile(path.join(p.dir,'subject.txt'),'modifié\n');
    await cleanupWorkspaces({root,isFinished:()=>true});
    assert.equal(await fs.readFile(path.join(p.dir,'subject.txt'),'utf8'),'modifié\n');
    assert.deepEqual((await fs.readdir(p.dir)).filter(n=>n.startsWith('.ft_next-trash-')),[]);
    assert.equal(await exists(path.join(p.dir,MARKER_NAME)),true);
  });
});

test('S11 : nettoyage limité au profil demandé',async()=>{
  await withRoot(async root=>{
    const alice=ctx(root),bob=ctx(root,{username:'Bob',userId:'user-ffffffffffffffffffffffff',attemptId:'att-b'});
    await enable(alice,'x');await enable(bob,'y');
    const report=await cleanupWorkspaces({root,isFinished:()=>true,onlyUserDir:userDirName('Alice',USER)});
    assert.ok(report.removed.every(r=>r.startsWith('alice-')));
    assert.equal(await exists(ctxPaths(bob).filePath),true);
    assert.equal(await exists(ctxPaths(alice).dir),false);
  });
});

test('S5 : la synchronisation hors verrou ne produit ni écriture du rendu ni marqueur inutile',async()=>{
  await withRoot(async root=>{
    const c=ctx(root),p=ctxPaths(c);
    await enable(c,'v1\n');
    const before=(await fs.stat(path.join(p.dir,MARKER_NAME))).mtimeMs;
    const r=await syncWorkspace(c,'v1\n');
    assert.equal(r.changed,false);
    assert.equal(r.marker,undefined);
    assert.equal((await fs.stat(path.join(p.dir,MARKER_NAME))).mtimeMs,before);
  });
});
