import {spawn, type ChildProcess} from 'node:child_process';
import {createServer} from 'node:net';
import {readFileSync} from 'node:fs';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import pg from 'pg';
const root=path.resolve(import.meta.dirname,'..');

type TestServer = {base:string; close:()=>Promise<void>; workspaceDir:string; editorConfig:string};
export type TestServerOptions = {env?:Record<string,string>};

export async function startTestServer(options:TestServerOptions={}):Promise<TestServer> {
  if (process.env.NEXT_URL) throw new Error('NEXT_URL externe incompatible avec le serveur de test isolé.');
  const {password}=JSON.parse(readFileSync(path.join(root,'.local/db.json'),'utf8'));
  const database='ft_next_test_'+randomBytes(12).toString('hex');
  const admin=new pg.Client({host:'127.0.0.1',port:54330,user:'next',database:'next',password});
  await admin.connect();
  let created=false;
  // Jamais le vrai dossier personnel : rendus et editor.json vivent dans un dossier jetable.
  const scratch=await mkdtemp(path.join(os.tmpdir(),'ft-next-test-'));
  const workspaceDir=path.join(scratch,'rendu');
  const editorConfig=path.join(scratch,'editor.json');
  let child:ChildProcess|undefined;
  let portServer:ReturnType<typeof createServer>|undefined;
  try {
    await admin.query(`CREATE DATABASE "${database}"`);
    created=true;
    const port=await new Promise<number>((resolve,reject)=>{
      portServer=createServer();
      portServer.once('error',reject);
      portServer.listen(0,'127.0.0.1',()=>resolve((portServer!.address() as import('node:net').AddressInfo).port));
    });
    await new Promise<void>((resolve,reject)=>portServer!.close(error=>error?reject(error):resolve()));
    portServer=undefined;
    const base=`http://127.0.0.1:${port}`;
    const output:string[]=[];
    child=spawn(process.execPath,['--import','tsx','src/server/index.ts'],{
      cwd:root,
      env:{...process.env,...options.env,NEXT_TEST_DATABASE:database,NEXT_PORT:String(port),FT_NEXT_WORKSPACE_DIR:workspaceDir,FT_NEXT_EDITOR_CONFIG:editorConfig},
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
          try {
            await admin.query(`DROP DATABASE "${database}"`);
            created=false;
          } finally {
            await admin.end();
            await rm(scratch,{recursive:true,force:true});
          }
        },workspaceDir,editorConfig};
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
    if(created) await admin.query(`DROP DATABASE "${database}"`).catch(()=>{});
    await admin.end().catch(()=>{});
    await rm(scratch,{recursive:true,force:true}).catch(()=>{});
    throw error;
  }
}
