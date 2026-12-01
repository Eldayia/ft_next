import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import {DATABASE_CONTAINER, DUMP_QUERIES, ensureSqliteReady, legacyDatabaseStatus, migratePostgres, sqliteStartStatus} from '../scripts/migrate-postgres.mjs';
import type {MigrationRunner} from '../scripts/migrate-postgres.mjs';
import {SCHEMA_VERSION} from '../scripts/sqlite-schema.mjs';

// Migration synthétique : racine d'installation jetable et faux podman/psql.
// Jamais le vrai .local/ ni le vrai conteneur.
const root=path.resolve(import.meta.dirname,'..');
const SECRET='FAKE-LEGACY-SECRET-0123456789abcdef';
type Table='users'|'auth_sessions'|'learner_state';
type Fixture={dir:string;local:string;calls:string[][];logs:string[];state:{exists:boolean;owner:string;running:boolean;failures:Partial<Record<Table,string>>;neverReady:boolean;createTargetOnPsql?:boolean};dumps:Record<Table,unknown>};

function fixture(init:{owner?:string;running?:boolean;exists?:boolean;dumps?:Partial<Record<Table,unknown>>;legacy?:boolean}={}){
  const dir=mkdtempSync(path.join(os.tmpdir(),'ft-next-mig-'));
  const local=path.join(dir,'.local');
  mkdirSync(local,{mode:0o700});
  if(init.legacy!==false)writeFileSync(path.join(local,'db.json'),JSON.stringify({password:SECRET})+'\n',{mode:0o600});
  const f:Fixture={dir,local,calls:[],logs:[],state:{exists:init.exists??true,owner:init.owner??dir,running:init.running??false,failures:{},neverReady:false},
    dumps:{users:[],auth_sessions:[],learner_state:[],...init.dumps}};
  const run:MigrationRunner=args=>{
    f.calls.push(args);
    const [kind,sub]=args;
    if(kind==='container'&&sub==='exists')return f.state.exists?{status:0,stdout:''}:{status:1,stdout:'',stderr:'no such container'};
    if(kind==='inspect'){
      if(args[2].includes('app.ft_next'))return {status:0,stdout:f.state.owner+'\n'};
      return {status:0,stdout:(f.state.running?'true':'false')+'\n'};
    }
    if(kind==='start'){f.state.running=true;return {status:0,stdout:DATABASE_CONTAINER+'\n'};}
    if(kind==='stop'){f.state.running=false;return {status:0,stdout:DATABASE_CONTAINER+'\n'};}
    if(kind==='exec'&&args[2]==='pg_isready')return f.state.neverReady?{status:1,stdout:'',stderr:'no response'}:{status:0,stdout:'accepting connections\n'};
    if(kind==='exec'&&args[2]==='psql'){
      // Course critique simulée : .local/ft-next.db apparaît pendant les lectures.
      if(f.state.createTargetOnPsql){f.state.createTargetOnPsql=false;writeFileSync(path.join(f.local,'ft-next.db'),'concurrent-db');}
      const table=(Object.keys(DUMP_QUERIES) as Table[]).find(t=>args.at(-1)===DUMP_QUERIES[t]);
      if(!table)throw new Error('requête de lecture inconnue : '+args.at(-1));
      const failure=f.state.failures[table];
      if(failure)return {status:3,stdout:'',stderr:`ERROR:  ${failure}: relation "${table}" does not exist\nLINE 1: SELECT\n`};
      return {status:0,stdout:JSON.stringify(f.dumps[table])+'\n'};
    }
    throw new Error(`appel podman inattendu : ${args.join(' ')}`);
  };
  const options={installRoot:dir,env:{},run,log:(line:string)=>{f.logs.push(line);},delay:async()=>{}};
  return {f,options};
}
const listing=(f:Fixture)=>readdirSync(f.local).sort();
const sqlite=(f:Fixture)=>new DatabaseSync(path.join(f.local,'ft-next.db'),{readOnly:true});
const rows=(db:DatabaseSync,sql:string)=>(db.prepare(sql).all() as Record<string,unknown>[]).map(row=>({...row}));
const sample=()=>({
  users:[{id:'user-1',username:'alice',must_change:false},{id:'user-2',username:'böb "quoted"\nline',must_change:true}],
  auth_sessions:[{token_hash:'a'.repeat(64),user_id:'user-1',expires_at_ms:1764542400000},{token_hash:'b'.repeat(64),user_id:null,expires_at_ms:1},{token_hash:'c'.repeat(64),user_id:'user-1',expires_at_ms:1764542400123}],
  learner_state:[{user_id:'user-1',version:7,data_type:'object',data:{schemaVersion:1,profile:{name:'Alice ✓',goal:1,examHistory:[],targetDate:null},attempts:[{id:'a1',status:'finished',runs:[]}],nested:{unicode:'é✓',escaped:'line\nbreak "quotes" \\ backslash',number:0.1,big:9007199254740991}},updated_at_ms:1764542400456}],
});
const forbidden=(f:Fixture)=>f.calls.filter(args=>/^(build|rm|rmi|volume|image|create|run)$/.test(args[0]??''));

test('migration réussie : JSONB et époques convertis, secret renommé, marqueur écrit, conteneur préservé puis arrêté',async()=>{
  const {f,options}=fixture({dumps:sample()});
  const report=await migratePostgres(options);
  assert.deepEqual(listing(f),['db.json.migrated','ft-next.db','migrated-from-postgres.json']);
  assert.equal(readFileSync(path.join(f.local,'db.json.migrated'),'utf8'),JSON.stringify({password:SECRET})+'\n','secret conservé tel quel');
  assert.equal(statSync(path.join(f.local,'ft-next.db')).mode&0o777,0o600);
  const db=sqlite(f);
  try{
    assert.deepEqual(rows(db,'SELECT id,username,must_change FROM users ORDER BY id'),[{id:'user-1',username:'alice',must_change:0},{id:'user-2',username:'böb "quoted"\nline',must_change:1}]);
    assert.deepEqual(rows(db,'SELECT token_hash,user_id,expires_at FROM auth_sessions ORDER BY token_hash'),[
      {token_hash:'a'.repeat(64),user_id:'user-1',expires_at:1764542400000},{token_hash:'b'.repeat(64),user_id:null,expires_at:1},{token_hash:'c'.repeat(64),user_id:'user-1',expires_at:1764542400123}]);
    const state=db.prepare('SELECT user_id,version,data,updated_at FROM learner_state').all()[0];
    assert.equal(state.user_id,'user-1');assert.equal(state.version,7);assert.equal(state.updated_at,1764542400456);
    assert.deepEqual(JSON.parse(state.data as string),(sample().learner_state[0] as {data:unknown}).data);
    assert.equal(db.prepare('PRAGMA user_version').get()!.user_version,SCHEMA_VERSION);
    assert.equal(db.prepare('PRAGMA integrity_check').get()!.integrity_check,'ok');
  }finally{db.close();}
  assert.match(report.migratedAt,/^\d{4}-\d{2}-\d{2}T/);
  assert.deepEqual(report.counts,{users:2,sessions:3,learnerStates:1});
  assert.deepEqual(report.missingTables,[]);
  assert.equal(report.legacyConfig,'renamed');
  assert.equal(report.container,DATABASE_CONTAINER);
  const marker=JSON.parse(readFileSync(path.join(f.local,'migrated-from-postgres.json'),'utf8'));
  assert.equal(marker.schema,1);assert.deepEqual(marker.counts,report.counts);assert.equal(marker.legacyConfig,'renamed');
  // Conteneur existant seulement : démarré puis arrêté, jamais construit ni supprimé ; aucun secret sur la ligne de commande.
  assert.deepEqual(forbidden(f),[]);
  const kinds=f.calls.map(args=>args.slice(0,2).join(' '));
  assert.equal(kinds.filter(k=>k==='start ft-next-db').length,1);
  assert.equal(kinds.filter(k=>k==='stop -t').length,1);
  assert.ok(kinds.indexOf('start ft-next-db')<kinds.indexOf('exec ft-next-db'));
  assert.ok(kinds.lastIndexOf('exec ft-next-db')<kinds.indexOf('stop -t'));
  const psql=f.calls.filter(args=>args[2]==='psql');
  assert.equal(psql.length,3);
  for(const args of psql){
    assert.deepEqual(args.slice(3,7),['-U','next','-d','next']);
    assert.ok(args.includes('-At')&&args.includes('ON_ERROR_STOP=1'));
    assert.ok(!args.join(' ').includes(SECRET)&&!args.some(a=>/PASSWORD|postgres:\/\/|127\.0\.0\.1/.test(a)));
  }
  for(const line of [...f.logs,JSON.stringify(marker)])assert.ok(!line.includes(SECRET),'aucun secret dans les journaux');
  assert.equal(legacyDatabaseStatus(f.dir),'sqlite');
  rmSync(f.dir,{recursive:true,force:true});
});

test('conteneur déjà démarré : ni start ni stop ; rien d’autre que la lecture',async()=>{
  const {f,options}=fixture({running:true,dumps:sample()});
  await migratePostgres(options);
  assert.deepEqual(f.calls.map(args=>args.slice(0,2).join(' ')),['container exists','inspect --format','inspect --format','exec ft-next-db','exec ft-next-db','exec ft-next-db','exec ft-next-db']);
  assert.equal(f.state.running,true);
  rmSync(f.dir,{recursive:true,force:true});
});

test('Podman indisponible : refus sans perte ; FT_NEXT_SKIP_PG_MIGRATION=1 est le seul contournement',async()=>{
  const {f,options}=fixture({exists:false});
  await assert.rejects(migratePostgres(options),/LEGACY_POSTGRES_UNAVAILABLE.*FT_NEXT_SKIP_PG_MIGRATION=1/);
  assert.deepEqual(listing(f),['db.json']);
  assert.equal(readFileSync(path.join(f.local,'db.json'),'utf8'),JSON.stringify({password:SECRET})+'\n');
  assert.equal(legacyDatabaseStatus(f.dir),'legacy');
  assert.equal(sqliteStartStatus({installRoot:f.dir,env:{}}),'legacy');
  await assert.rejects(ensureSqliteReady(options),/LEGACY_POSTGRES_UNAVAILABLE/);
  assert.deepEqual(listing(f),['db.json']);
  const podmanCalls=f.calls.length;
  const bypass=await ensureSqliteReady({...options,env:{FT_NEXT_SKIP_PG_MIGRATION:'1'}});
  assert.deepEqual(bypass,{status:'bypassed'});
  assert.equal(sqliteStartStatus({installRoot:f.dir,env:{FT_NEXT_SKIP_PG_MIGRATION:'true'}}),'legacy','seul 1 est accepté');
  assert.equal(sqliteStartStatus({installRoot:f.dir,env:{FT_NEXT_DB_PATH:'/tmp/x.db'}}),'isolated');
  assert.equal(f.calls.length,podmanCalls,'aucun nouvel appel podman pour un contournement ou une base isolée');
  rmSync(f.dir,{recursive:true,force:true});
});

test('échec de lecture psql ou base déjà présente : base temporaire nettoyée, secret intact, conteneur arrêté',async()=>{
  const {f,options}=fixture({dumps:sample()});
  f.state.failures.learner_state='XX000';
  await assert.rejects(migratePostgres(options),/DUMP_FAILED.*learner_state/);
  assert.deepEqual(listing(f),['db.json']);
  assert.equal(f.calls.filter(args=>args[0]==='stop').length,1);
  const other=fixture();
  writeFileSync(path.join(other.f.local,'ft-next.db'),'');
  await assert.rejects(migratePostgres(other.options),/SQLITE_ALREADY_PRESENT/);
  assert.deepEqual(listing(other.f),['db.json','ft-next.db']);
  assert.equal(other.f.calls.length,0,'refus avant tout appel podman');
  assert.equal(legacyDatabaseStatus(other.f.dir),'sqlite');
  rmSync(f.dir,{recursive:true,force:true});rmSync(other.f.dir,{recursive:true,force:true});
});

test('propriétaire différent : refus avant démarrage ; FT_NEXT_MIGRATE_OWNER_FROM exact autorise ; db.json.migrated existant refusé',async()=>{
  const {f,options}=fixture({owner:'/elsewhere/old-install',dumps:sample()});
  await assert.rejects(migratePostgres(options),/CONTAINER_OWNER_MISMATCH.*\/elsewhere\/old-install/);
  assert.ok(f.calls.every(args=>args[0]!=='start'));
  assert.deepEqual(listing(f),['db.json']);
  await migratePostgres({...options,env:{FT_NEXT_MIGRATE_OWNER_FROM:'/elsewhere/old-install'}});
  assert.deepEqual(listing(f),['db.json.migrated','ft-next.db','migrated-from-postgres.json']);
  const again=fixture();
  writeFileSync(path.join(again.f.local,'db.json.migrated'),'{"password":"older"}\n');
  await assert.rejects(migratePostgres(again.options),/LEGACY_BACKUP_EXISTS/);
  assert.equal(again.f.calls.length,0);
  assert.equal(readFileSync(path.join(again.f.local,'db.json.migrated'),'utf8'),'{"password":"older"}\n');
  rmSync(f.dir,{recursive:true,force:true});rmSync(again.f.dir,{recursive:true,force:true});
});

test('tables absentes (42P01) : aucune donnée à lire, migration réussie et signalée',async()=>{
  const {f,options}=fixture();
  f.state.failures={users:'42P01',auth_sessions:'42P01',learner_state:'42P01'};
  const report=await migratePostgres(options);
  assert.deepEqual(report.counts,{users:0,sessions:0,learnerStates:0});
  assert.deepEqual(report.missingTables,['users','auth_sessions','learner_state']);
  assert.deepEqual(listing(f),['db.json.migrated','ft-next.db','migrated-from-postgres.json']);
  rmSync(f.dir,{recursive:true,force:true});
});

test('données ou volume invalides : abandon sans perte, aucune base créée',async()=>{
  const cases:Partial<Record<Table,unknown>>[]=[
    {learner_state:[{user_id:'user-1',version:1,data_type:'array',data:[1,2],updated_at_ms:1}]},
    {learner_state:[{user_id:'user-1',version:1,data_type:'object',data:{a:1},updated_at_ms:null}]},
    {auth_sessions:[{token_hash:'a'.repeat(64),user_id:'user-1',expires_at_ms:'1764542400000'}]},
    {users:[{id:'user-1',username:42,must_change:false}]},
  ];
  for(const dumps of cases){
    const {f,options}=fixture({dumps:dumps as Partial<Record<Table,unknown>>});
    await assert.rejects(migratePostgres(options),/DUMP_ROW_INVALID/);
    assert.deepEqual(listing(f),['db.json']);
    rmSync(f.dir,{recursive:true,force:true});
  }
  const huge=fixture({dumps:{users:[{id:'user-1',username:'alice',must_change:false}]}});
  await assert.rejects(migratePostgres({...huge.options,limits:{dumpBytes:10}}),/DUMP_TOO_LARGE/);
  assert.deepEqual(listing(huge.f),['db.json']);
  const dangling=fixture({dumps:{users:[{id:'user-1',username:'alice',must_change:false}],auth_sessions:[{token_hash:'a'.repeat(64),user_id:'ghost',expires_at_ms:1}]}});
  await assert.rejects(migratePostgres(dangling.options),/FOREIGN KEY/);
  assert.deepEqual(listing(dangling.f),['db.json']);
  rmSync(huge.f.dir,{recursive:true,force:true});rmSync(dangling.f.dir,{recursive:true,force:true});
});

test('PostgreSQL ne répond pas : abandon dans le délai, sans perte, conteneur arrêté',async()=>{
  const {f,options}=fixture();
  f.state.neverReady=true;
  await assert.rejects(migratePostgres({...options,limits:{readyTimeoutMs:0}}),/POSTGRES_NOT_READY/);
  assert.deepEqual(listing(f),['db.json']);
  assert.equal(f.calls.filter(args=>args[0]==='stop').length,1);
  rmSync(f.dir,{recursive:true,force:true});
});

test('activation sans écrasement : une cible préexistante n’est jamais remplacée',()=>{
  // Le primitive d'activation lui-même (lien dur, pas rename) : une cible
  // existante reste intacte et le temporaire est laissé à l'appelant, puis la
  // cible libre est activée et le temporaire disparaît (même inode, 0600).
  const probe=mkdtempSync(path.join(os.tmpdir(),'ft-next-act-'));
  try{
    const script=[
      `import {writeFileSync,readFileSync,existsSync,rmSync} from 'node:fs';`,
      `const {activateNoClobber}=await import(${JSON.stringify(path.join(root,'scripts/migrate-postgres.mjs'))});`,
      `const dir=${JSON.stringify(probe)},temporary=dir+'/incoming.db',target=dir+'/ft-next.db';`,
      `writeFileSync(temporary,'migrated');writeFileSync(target,'pre-existing');`,
      `const refused=activateNoClobber(temporary,target);`,
      `const kept=readFileSync(target,'utf8'),temporaryIntact=existsSync(temporary);`,
      `rmSync(target);`,
      `const activated=activateNoClobber(temporary,target);`,
      `const moved=readFileSync(target,'utf8'),temporaryGone=!existsSync(temporary);`,
      `console.log(JSON.stringify({refused,kept,temporaryIntact,activated,moved,temporaryGone}));`,
    ].join('\n');
    const result=spawnSync(process.execPath,['--input-type=module','-e',script],{encoding:'utf8',timeout:20000});
    assert.equal(result.status,0,result.stderr);
    assert.deepEqual(JSON.parse(result.stdout.trim()),{refused:false,kept:'pre-existing',temporaryIntact:true,activated:true,moved:'migrated',temporaryGone:true});
  }finally{rmSync(probe,{recursive:true,force:true});}
});

test('base créée concurremment pendant la lecture : refus sans écrasement, base concurrente et secret intacts',async()=>{
  const {f,options}=fixture({dumps:sample()});
  f.state.createTargetOnPsql=true; // .local/ft-next.db apparaît pendant les lectures psql
  await assert.rejects(migratePostgres(options),/SQLITE_ALREADY_PRESENT.*est apparu pendant la migration/);
  assert.equal(readFileSync(path.join(f.local,'ft-next.db'),'utf8'),'concurrent-db','la base concurrente n’est jamais écrasée');
  assert.equal(readFileSync(path.join(f.local,'db.json'),'utf8'),JSON.stringify({password:SECRET})+'\n','secret intact, non renommé');
  assert.deepEqual(listing(f),['db.json','ft-next.db'],'ni marqueur, ni db.json.migrated, ni base temporaire oubliée');
  assert.equal(f.calls.filter(args=>args[0]==='stop').length,1);
  rmSync(f.dir,{recursive:true,force:true});
});

test('secret conservé : régulier seul, resserré à 0600 ; .local hérité resserré à 0700 ; lien symbolique refusé',{skip:process.platform==='win32'},async()=>{
  // Installation plus ancienne et plus permissive : .local 0755, secret 0644.
  const {f,options}=fixture({dumps:sample()});
  chmodSync(f.local,0o755);
  chmodSync(path.join(f.local,'db.json'),0o644);
  const report=await migratePostgres(options);
  assert.equal(statSync(f.local).mode&0o777,0o700,'.local hérité resserré à 0700');
  assert.equal(statSync(path.join(f.local,'db.json.migrated')).mode&0o777,0o600,'secret conservé resserré à 0600');
  assert.equal(report.legacyConfig,'renamed');
  rmSync(f.dir,{recursive:true,force:true});
  // db.json symbolique : jamais suivi, refus avant tout appel podman, sans perte.
  const linky=fixture({legacy:false});
  writeFileSync(path.join(linky.f.dir,'real-secret.json'),'{"password":"elsewhere"}');
  symlinkSync(path.join(linky.f.dir,'real-secret.json'),path.join(linky.f.local,'db.json'));
  await assert.rejects(migratePostgres(linky.options),/LEGACY_CONFIG_INVALID.*fichier régulier/);
  assert.equal(linky.f.calls.length,0,'refus avant tout appel podman');
  assert.deepEqual(listing(linky.f),['db.json']);
  assert.equal(lstatSync(path.join(linky.f.local,'db.json')).isSymbolicLink(),true,'lien laissé intact');
  assert.equal(readFileSync(path.join(linky.f.dir,'real-secret.json'),'utf8'),'{"password":"elsewhere"}','cible du lien jamais touchée');
  rmSync(linky.f.dir,{recursive:true,force:true});
});

test('ensureSqliteReady : fresh, legacy (migre), sqlite (idempotent), isolé ; sans base héritée, refus explicite',async()=>{
  const fresh=fixture({legacy:false});
  assert.equal(legacyDatabaseStatus(fresh.f.dir),'fresh');
  assert.deepEqual(await ensureSqliteReady(fresh.options),{status:'fresh'});
  await assert.rejects(migratePostgres(fresh.options),/LEGACY_CONFIG_MISSING/);
  assert.deepEqual(listing(fresh.f),[]);
  const legacy=fixture({dumps:sample()});
  const first=await ensureSqliteReady(legacy.options);
  assert.equal(first.status,'migrated');
  assert.equal(first.report!.counts.users,2);
  const calls=legacy.f.calls.length;
  assert.deepEqual(await ensureSqliteReady(legacy.options),{status:'sqlite'});
  assert.equal(legacy.f.calls.length,calls,'rien à refaire');
  rmSync(fresh.f.dir,{recursive:true,force:true});rmSync(legacy.f.dir,{recursive:true,force:true});
});

test('aucun effet à l’import du script ; les requêtes de lecture restent sans mot de passe',()=>{
  const result=spawnSync(process.execPath,['--input-type=module','-e',`import('${path.join(root,'scripts/migrate-postgres.mjs')}').then(m=>console.log(Object.keys(m).length>0?'imported':''))`],{cwd:root,encoding:'utf8',timeout:20000});
  assert.equal(result.status,0,result.stderr);
  assert.equal(result.stdout.trim(),'imported');
  for(const sql of Object.values(DUMP_QUERIES)){
    assert.match(sql,/COALESCE\(json_agg\(t\), '\[\]'::json\)/);
    assert.doesNotMatch(sql,/password|PASSWORD/);
  }
  assert.match(DUMP_QUERIES.auth_sessions,/expires_at_ms/);
  assert.match(DUMP_QUERIES.learner_state,/data_type/);
});
