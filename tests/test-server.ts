import {spawn, type ChildProcess} from 'node:child_process';
import {createServer} from 'node:net';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
const root=path.resolve(import.meta.dirname,'..');

type TestServer = {base:string; close:()=>Promise<void>; workspaceDir:string; editorConfig:string; dbPath:string};
export type TestServerOptions = {env?:Record<string,string>};

// Plus de PostgreSQL : chaque serveur de test reçoit sa base SQLite jetable
// (FT_NEXT_DB_PATH) dans son dossier de travail. Jamais le vrai .local/.
export async function startTestServer(options:TestServerOptions={}):Promise<TestServer> {
  if (process.env.NEXT_URL) throw new Error('NEXT_URL externe incompatible avec le serveur de test isolé.');
  // Jamais le vrai dossier personnel : rendus, editor.json et base vivent dans un dossier jetable.
  const scratch=await mkdtemp(path.join(os.tmpdir(),'ft-next-test-'));
  const workspaceDir=path.join(scratch,'rendu');
  const editorConfig=path.join(scratch,'editor.json');
  const dbPath=path.join(scratch,'ft-next-test.db');
  const env:Record<string,string|undefined>={...process.env,...options.env};
  delete env.NEXT_TEST_DATABASE;
  let child:ChildProcess|undefined;
  let portServer:ReturnType<typeof createServer>|undefined;
  try {
    const port=await new Promise<number>((resolve,reject)=>{
      portServer=createServer();
      portServer.once('error',reject);
      portServer.listen(0,'127.0.0.1',()=>resolve((portServer!.address() as import('node:net').AddressInfo).port));
    });
    await new Promise<void>((resolve,reject)=>portServer!.close(error=>error?reject(error):resolve()));
    portServer=undefined;
    const base=`http://127.0.0.1:${port}`;
    const output:string[]=[];
    // Hermeticite : aucun serveur de test n'interroge GitHub (FT_NEXT_UPDATE_CHECK=0).
    // Une release publiee plus recente que package.json ferait apparaitre la notice de mise
    // a jour, placee en position fixe au-dessus de l'UI, et les clics des scenarios seraient
    // interceptes. Les scenarios qui testent cette notice mockent /api/updates cote navigateur
    // (page.route), donc restent independants de ce reglage.
    child=spawn(process.execPath,['--import','tsx','src/server/index.ts'],{
      cwd:root,
      env:{...env,FT_NEXT_DB_PATH:dbPath,NEXT_PORT:String(port),FT_NEXT_WORKSPACE_DIR:workspaceDir,FT_NEXT_EDITOR_CONFIG:editorConfig,FT_NEXT_UPDATE_CHECK:'0'},
      stdio:['ignore','pipe','pipe'],
    });
    child.stdout?.on('data',b=>output.push(b.toString()));
    child.stderr?.on('data',b=>output.push(b.toString()));
    const stop=async()=>{
      if(!child || child.exitCode!==null || child.signalCode!==null)return;
      child.kill('SIGTERM');
      let timer:NodeJS.Timeout|undefined;
      await Promise.race([
        new Promise<void>(resolve=>child!.once('exit',()=>resolve())),
        new Promise<void>(resolve=>{timer=setTimeout(resolve,3000);}),
      ]);
      if(timer)clearTimeout(timer);
      if(child.exitCode===null&&child.signalCode===null) {
        child.kill('SIGKILL');
        await new Promise<void>(resolve=>child!.once('exit',()=>resolve()));
      }
    };
    const deadline=Date.now()+15000;
    while(Date.now()<deadline) {
      if(child.exitCode!==null||child.signalCode!==null)throw new Error(`Serveur de test arrêté au démarrage: ${output.join('').slice(-2000)}`);
      try {
        const response=await fetch(base+'/api/health');
        if(response.ok) return {base,close:async()=>{
          await stop();
          await rm(scratch,{recursive:true,force:true});
        },workspaceDir,editorConfig,dbPath};
      } catch {}
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    throw new Error(`Serveur de test non prêt après 15 s: ${output.join('').slice(-2000)}`);
  } catch(error) {
    if(child && child.exitCode===null && child.signalCode===null) {
      child.kill('SIGTERM');
      await new Promise<void>(resolve=>child!.once('exit',()=>resolve()));
    }
    if(portServer?.listening) await new Promise<void>(resolve=>portServer!.close(()=>resolve()));
    await rm(scratch,{recursive:true,force:true}).catch(()=>{});
    throw error;
  }
}
