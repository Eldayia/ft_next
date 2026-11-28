import { existsSync, mkdirSync, writeFileSync, readFileSync, statSync } from 'node:fs';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import {sameInstallationPath} from './path-identity.js';

const root=path.resolve(import.meta.dirname,'..');
const local=path.join(root,'.local');
mkdirSync(local,{recursive:true,mode:0o700});

const file=path.join(local,'db.json');
if(!existsSync(file)) writeFileSync(file,JSON.stringify({password:randomBytes(32).toString('hex')}),{mode:0o600});
const {password}=JSON.parse(readFileSync(file,'utf8'));

const envFile=path.join(local,'postgres.env');
writeFileSync(envFile,`POSTGRES_USER=next\nPOSTGRES_DB=next\nPOSTGRES_PASSWORD=${password}\n`,{mode:0o600});

function run(args:string[]){return execFileSync('podman',args,{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();}

// Sous Windows, Podman s'exécute dans une machine virtuelle WSL2 qu'il faut
// créer au premier lancement puis démarrer après chaque redémarrage.
if(process.platform==='win32'){
  let ready=false;
  try{run(['info']);ready=true;}catch{}
  if(!ready){
    if(!run(['machine','list','--format','{{.Name}}'])) execFileSync('podman',['machine','init'],{stdio:['ignore','inherit','inherit']});
    // On garde le message de Podman : c'est lui qui permet de diagnostiquer
    // (virtualisation désactivée, WSL à mettre à jour, machine corrompue…).
    let startError='';
    try{execFileSync('podman',['machine','start'],{encoding:'utf8',stdio:['ignore','pipe','pipe']});}
    catch(e:any){startError=String(e.stderr||e.stdout||e.message||'').trim();}
    try{run(['info']);}catch(e:any){
      const detail=(startError||String(e.stderr||e.message||'')).trim().split('\n').slice(-6).join('\n');
      throw new Error('La machine Podman ne démarre pas.'+(detail?'\n\nMessage de Podman :\n'+detail:'')+'\n\nEssaie dans PowerShell : wsl --update, puis podman machine start.');
    }
  }
}

// These resource names and PostgreSQL credentials are persistent data
// identifiers. Keep them stable across the Ft_Next brand change.
const dbName='next-friends-db';
const dbVolume='next-friends-postgres';
let exists=false;
try{run(['container','exists',dbName]);exists=true;}catch{}

if(exists){
  const owner=run(['inspect','--format','{{index .Config.Labels "app.next.friends"}}',dbName]);
  // A legacy symlink may still be used by launchers after the directory is
  // renamed. Resolve only existing paths; aliases to this exact installation
  // are the same owner and must not trigger container recreation.
  if(owner && owner!==root && !sameInstallationPath(owner,root)){
    const migrationFrom=process.env.FT_NEXT_MIGRATE_OWNER_FROM;
    if(!migrationFrom || path.resolve(migrationFrom)!==owner)
      throw new Error(`Le conteneur existant appartient à une autre installation (${owner}). Pour autoriser explicitement son déplacement, définis FT_NEXT_MIGRATE_OWNER_FROM avec son ancien chemin exact.`);

    const oldConfig=path.join(owner,'.local','db.json');
    if(!existsSync(oldConfig))
      throw new Error('Migration refusée : le fichier de configuration de l’installation précédente est introuvable.');
    const oldPassword=JSON.parse(readFileSync(oldConfig,'utf8')).password;
    if(typeof oldPassword!=='string'||typeof password!=='string')
      throw new Error('Migration refusée : configuration PostgreSQL invalide.');
    const oldHash=Buffer.from(oldPassword);
    const newHash=Buffer.from(password);
    if(oldHash.length!==newHash.length||!timingSafeEqual(oldHash,newHash))
      throw new Error('Migration refusée : les configurations PostgreSQL des deux installations ne correspondent pas.');
    const mountedVolume=run(['inspect','--format','{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql/data"}}{{.Name}}{{end}}{{end}}',dbName]);
    if(mountedVolume!==dbVolume)
      throw new Error(`Migration refusée : le conteneur n’utilise pas le volume attendu (${dbVolume}).`);

    // Podman container labels cannot be changed in-place. Recreate only the
    // container, never its named volume; the exact path + shared secret above
    // are required as proof before doing so.
    run(['rm','-f',dbName]);
    run(['run','-d','--name',dbName,'--label',`app.next.friends=${root}`,'--env-file',envFile,'-p','127.0.0.1:54330:5432','-v',`${dbVolume}:/var/lib/postgresql/data`,'docker.io/library/postgres:17-alpine']);
  }else{
    run(['start',dbName]);
  }
}else{
  run(['run','-d','--name',dbName,'--label',`app.next.friends=${root}`,'--env-file',envFile,'-p','127.0.0.1:54330:5432','-v',`${dbVolume}:/var/lib/postgresql/data`,'docker.io/library/postgres:17-alpine']);
}

for(let i=0;i<60;i++){
  try{run(['exec',dbName,'pg_isready','-U','next','-d','next']);break;}
  catch{if(i===59)throw new Error('PostgreSQL ne répond pas.');await new Promise(r=>setTimeout(r,500));}
}

const imageFile=path.join(local,'runner-image');
const containerfile=path.join(root,'scripts','Containerfile.runner');
// runner.ts reads this image reference from .local/runner-image; keep the
// technical image tag stable to preserve existing installations.
const imageTag='localhost/next-friends-runner:1';
const rebuild=!existsSync(imageFile)||statSync(imageFile).mtimeMs<statSync(containerfile).mtimeMs;
if(rebuild){
  run(['build','-t',imageTag,'-f',containerfile,path.join(root,'scripts')]);
  writeFileSync(imageFile,imageTag+'\n',{mode:0o600});
}

console.log('Services Ft_Next prêts.');
