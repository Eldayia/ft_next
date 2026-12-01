import {test, beforeEach, after} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {all, assertPrivateDirectory, closeDatabase, createSession, databasePath, get, learnerStateRows, learnerStateUserIds, migrate, sessionUser, transaction} from '../src/server/db-local.js';
import {finishedAttemptKeys, mutate, peekAttempt, readState} from '../src/server/store.js';
import {SCHEMA_VERSION} from '../scripts/sqlite-schema.mjs';
import {startAttempt} from '../src/core/engine.js';
import {exerciseById} from '../content/exercises.js';

// Base SQLite isolée par FT_NEXT_DB_PATH ; jamais le vrai .local/.
const root=path.resolve(import.meta.dirname,'..');
const previous=process.env.FT_NEXT_DB_PATH;
const scratch=mkdtempSync(path.join(os.tmpdir(),'ft-next-db-'));
const file=path.join(scratch,'nested','ft-next.db');
const delay=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
// Une base neuve par test : fermeture, suppression, puis réouverture (migrate()).
beforeEach(async()=>{await closeDatabase();rmSync(scratch,{recursive:true,force:true});process.env.FT_NEXT_DB_PATH=file;});
after(async()=>{await closeDatabase();if(previous===undefined)delete process.env.FT_NEXT_DB_PATH;else process.env.FT_NEXT_DB_PATH=previous;rmSync(scratch,{recursive:true,force:true});});

const child=(expression:string,env:Record<string,string>={})=>spawnSync(process.execPath,['--import','tsx','--input-type=module','-e',expression],{cwd:root,env:{...process.env,...env},encoding:'utf8',timeout:30000});
// learner_state référence users : un test de mutate()/readState() sur un blaze isolé doit d'abord créer l'utilisateur.
const ensureUser=(id:string)=>transaction(db=>db.run('INSERT INTO users(id,username,password_hash,must_change) VALUES(?,?,?,0)',id,id,''));

test('configuration DB : FT_NEXT_DB_PATH relatif ou vide est refusé avant toute ouverture ; défaut .local/ft-next.db',()=>{
  for(const value of ['', '   ', 'relative/ft-next.db', '.local/x.db', '/tmp/x\0y'])
    assert.throws(()=>databasePath({FT_NEXT_DB_PATH:value}),/chemin absolu/,JSON.stringify(value));
  assert.equal(databasePath({}),path.join(root,'.local','ft-next.db'));
  assert.equal(databasePath({FT_NEXT_DB_PATH:file}),file);
  assert.equal(existsSync(scratch),false,'aucun fichier créé par la seule configuration');
});

test('import sans effet : aucun fichier créé, aucune migration héritée déclenchée',()=>{
  const probe=path.join(scratch,'probe.db');
  const expression=`import {databasePath} from './src/server/db-local.ts'; import {existsSync} from 'node:fs'; console.log(databasePath(), existsSync(process.env.FT_NEXT_DB_PATH));`;
  const result=child(expression,{FT_NEXT_DB_PATH:probe});
  assert.equal(result.status,0,result.stderr);
  assert.equal(result.stdout.trim(),`${probe} false`);
});

test('migrate() : WAL, clés étrangères, base 0600 dans un dossier 0700 ; closeDatabase() idempotente, réouverture persistante',async()=>{
  await migrate();await migrate();
  assert.equal(statSync(path.dirname(file)).mode&0o777,0o700);
  assert.equal(statSync(file).mode&0o777,0o600);
  for(const suffix of ['-wal','-shm'])if(existsSync(file+suffix))assert.equal(statSync(file+suffix).mode&0o777,0o600,suffix);
  assert.deepEqual(get('PRAGMA journal_mode'),{journal_mode:'wal'});
  assert.deepEqual(get('PRAGMA user_version'),{user_version:SCHEMA_VERSION});
  assert.equal((await transaction(db=>db.get<{foreign_keys:number}>('PRAGMA foreign_keys')))!.foreign_keys,1);
  // Clé étrangère appliquée : une progression sans utilisateur est refusée.
  await assert.rejects(transaction(db=>{db.run('INSERT INTO learner_state(user_id,data,updated_at) VALUES(?,?,?)','ghost','{}',Date.now());}),/FOREIGN KEY/);
  const expires=Date.now()+86_400_000;
  const alice=await createSession('alice','a'.repeat(64),expires,()=> 'user-alice');
  assert.deepEqual(alice,{id:'user-alice',username:'alice',must_change:false});
  assert.deepEqual(await transaction(db=>db.all('SELECT id,username,password_hash,must_change FROM users')),[{id:'user-alice',username:'alice',password_hash:'',must_change:0}]);
  assert.deepEqual(await transaction(db=>db.all('SELECT token_hash,user_id,expires_at FROM auth_sessions')),[{token_hash:'a'.repeat(64),user_id:'user-alice',expires_at:expires}]);
  await closeDatabase();await closeDatabase();
  assert.equal(existsSync(file+'-wal'),false,'WAL fusionné à la fermeture');
  assert.equal(existsSync(file+'-shm'),false);
  await migrate();
  assert.deepEqual(sessionUser('a'.repeat(64),Date.now()),{id:'user-alice',username:'alice',must_change:false});
  assert.equal(sessionUser('a'.repeat(64),expires+1),null,'session expirée ignorée');
});

test('liens symboliques refusés : la base et ses -wal/-shm ne sont jamais chmodés à travers un lien',{skip:process.platform==='win32'},async()=>{
  // La base elle-même : un lien symbolique n'est ni ouvert ni créé au travers.
  mkdirSync(scratch,{recursive:true});
  const decoy=path.join(scratch,'decoy.db');
  writeFileSync(decoy,'cible');chmodSync(decoy,0o644);
  process.env.FT_NEXT_DB_PATH=path.join(scratch,'link.db');
  symlinkSync(decoy,path.join(scratch,'link.db'));
  await assert.rejects(migrate(),/n'est pas un fichier régulier : link\.db/);
  assert.equal(readFileSync(decoy,'utf8'),'cible');
  assert.equal(statSync(decoy).mode&0o777,0o644,'le fichier pointé n’est jamais chmodé');
  // Un -wal symbolique : refus avant toute ouverture, cible intacte.
  process.env.FT_NEXT_DB_PATH=file;
  await migrate();await closeDatabase();
  const walTarget=path.join(scratch,'elsewhere-wal');
  writeFileSync(walTarget,'wal');chmodSync(walTarget,0o644);
  symlinkSync(walTarget,file+'-wal');
  await assert.rejects(migrate(),/n'est pas un fichier régulier : ft-next\.db-wal/);
  assert.equal(statSync(walTarget).mode&0o777,0o644,'jamais chmodé à travers le -wal symbolique');
  assert.equal(lstatSync(file+'-wal').isSymbolicLink(),true);
});

test('dossier parent : un dossier possédé plus permissif est resserré à 0700 ; un lien symbolique final est refusé',{skip:process.platform==='win32'},async()=>{
  // .local plus permissif hérité d'une installation plus ancienne : resserré.
  mkdirSync(path.dirname(file),{recursive:true});
  chmodSync(path.dirname(file),0o755);
  await migrate();
  assert.equal(statSync(path.dirname(file)).mode&0o777,0o700,'dossier parent resserré à 0700');
  assert.equal(statSync(file).mode&0o777,0o600);
  await closeDatabase();
  // Lien symbolique final : jamais suivi, aucune base créée au travers.
  const real=path.join(scratch,'real-storage');mkdirSync(real);
  const linked=path.join(scratch,'link-storage');symlinkSync(real,linked);
  process.env.FT_NEXT_DB_PATH=path.join(linked,'ft-next.db');
  await assert.rejects(migrate(),/n'est pas un répertoire : .*link-storage/);
  assert.equal(existsSync(path.join(real,'ft-next.db')),false,'aucune base créée à travers le lien');
});

test('assertPrivateDirectory : dossier d’un autre utilisateur accepté seulement s’il est déjà privé',{skip:process.platform==='win32'},()=>{
  const dir=path.join(scratch,'checks');mkdirSync(dir,{recursive:true});
  const foreign=(process.getuid?.()??0)+1;
  chmodSync(dir,0o700);
  assertPrivateDirectory(dir,foreign); // déjà privé : accepté
  assert.equal(statSync(dir).mode&0o777,0o700,'aucun serrage possible sur un dossier d’un autre utilisateur');
  chmodSync(dir,0o750);
  assert.throws(()=>assertPrivateDirectory(dir,foreign),/n'est pas privé/);
  assert.equal(statSync(dir).mode&0o777,0o750,'droits inchangés après refus');
  assertPrivateDirectory(dir); // possédé : resserré
  assert.equal(statSync(dir).mode&0o777,0o700);
  // Un fichier à la place du dossier : refusé.
  const asFile=path.join(scratch,'not-a-dir');writeFileSync(asFile,'x');
  assert.throws(()=>assertPrivateDirectory(asFile),/n'est pas un répertoire/);
});

test('mutate() sérialise toutes les écritures : 60 mutations concurrentes avec attente, aucune perte',async()=>{
  await migrate();
  await ensureUser('u');
  await Promise.all(Array.from({length:60},(_,i)=>mutate('u',async s=>{await delay((i%5)*3);s.events.push({id:'e'+i,at:new Date().toISOString(),type:'concurrent',data:{i}});return i;})));
  const [row]=all<{version:number;data:string}>('SELECT version,data FROM learner_state WHERE user_id=?','u');
  const events=(JSON.parse(row.data) as {events:{id:string;type:string}[]}).events.filter(e=>e.type==='concurrent');
  assert.equal(events.length,60);
  assert.equal(new Set(events.map(e=>e.id)).size,60);
  assert.equal(row.version,60,'chaque mutation a incrémenté la version exactement une fois');
  assert.deepEqual(learnerStateUserIds(),['u']);
});

test('lectures : la connexion de lecture ne voit que les données validées ; les autres écritures attendent la file',async()=>{
  await ensureUser('u');
  let first='';
  await mutate('u',s=>{first=startAttempt(s,exerciseById('ft_putchar'),'free').id;});
  assert.equal((await peekAttempt('u',first))?.id,first);
  let release!:(value:unknown)=>void;
  const gate=new Promise<unknown>(resolve=>{release=resolve;});
  let second='';
  const pending=mutate('u',async s=>{second=startAttempt(s,exerciseById('ft_putchar'),'free').id;await gate;});
  let queuedDone=false;
  const queued=mutate('u',()=>{queuedDone=true;});
  await delay(30);
  assert.equal(await peekAttempt('u',second),undefined,'état en cours de transaction invisible');
  assert.equal((await peekAttempt('u',first))?.id,first,'anciennes données toujours lisibles');
  assert.equal(queuedDone,false,'écriture suivante en attente');
  release(null);
  await Promise.all([pending,queued]);
  assert.equal((await peekAttempt('u',second))?.id,second);
  assert.equal(queuedDone,true);
});

test('rollback sur erreur : aucune écriture ni version incrémentée, la file continue',async()=>{
  await ensureUser('u');
  await mutate('u',s=>{s.events.push({id:'kept',at:'2026-01-01T00:00:00.000Z',type:'t',data:{}});});
  const before=all('SELECT version,data FROM learner_state WHERE user_id=?','u');
  await assert.rejects(mutate('u',async s=>{s.events.push({id:'lost',at:'x',type:'t',data:{}});await delay(10);throw new Error('boom');}),/boom/);
  await assert.rejects(mutate('u',s=>{s.events.push({id:'lost2',at:'x',type:'t',data:{}});throw new Error('synchrone');}),/synchrone/);
  assert.deepEqual(all('SELECT version,data FROM learner_state WHERE user_id=?','u'),before);
  assert.equal(await mutate('u',s=>s.events.filter(e=>e.type==='t').length),1);
  assert.equal((await readState('u')).events.filter(e=>e.type==='t').length,1);
});

test('closeDatabase() attend les écritures en cours avant de fermer',async()=>{
  await ensureUser('u');
  let release!:(value:unknown)=>void;
  const gate=new Promise<unknown>(resolve=>{release=resolve;});
  const pending=mutate('u',async s=>{await gate;s.events.push({id:'late',at:'x',type:'t',data:{}});return 'done';});
  let closed=false;
  const closing=closeDatabase().then(()=>{closed=true;});
  await delay(30);
  assert.equal(closed,false,'fermeture en attente de la transaction');
  release(null);
  assert.equal(await pending,'done');
  await closing;
  assert.equal(closed,true);
  await migrate();
  const rows=learnerStateRows();
  assert.deepEqual(rows.map(r=>r.userId),['u']);
  assert.equal(((rows[0]!.data as {events:{type:string}[]}).events).filter(e=>e.type==='t').length,1);
});

test('finishedAttemptKeys lit le JSON en JavaScript : seules les tentatives terminées ; JSON illisible signalé, jamais écrasé',async()=>{
  await transaction(db=>{
    for(const id of ['user-a','user-b'])db.run('INSERT INTO users(id,username,password_hash,must_change) VALUES(?,?,?,0)',id,id,'');
    db.run('INSERT INTO learner_state(user_id,data,updated_at) VALUES(?,?,?)','user-a',JSON.stringify({attempts:[{id:'done',status:'finished'},{id:'live',status:'active'},{status:'finished'},null,'x']}),Date.now());
    db.run('INSERT INTO learner_state(user_id,data,updated_at) VALUES(?,?,?)','user-b',JSON.stringify({attempts:'pas une liste'}),Date.now());
  });
  assert.deepEqual([...await finishedAttemptKeys()],['user-a/done']);
  assert.deepEqual(learnerStateUserIds(),['user-a','user-b']);
  await transaction(db=>db.run('UPDATE learner_state SET data=? WHERE user_id=?','{broken','user-b'));
  assert.throws(()=>learnerStateRows(),/LEARNER_STATE_INVALID/);
  await assert.rejects(mutate('user-b',()=>{}),/LEARNER_STATE_INVALID/);
  assert.equal((await transaction(db=>db.get<{data:string}>('SELECT data FROM learner_state WHERE user_id=?','user-b')))!.data,'{broken');
});

test('une base plus récente que le schéma connu est refusée sans modification',async()=>{
  await migrate();await closeDatabase();
  const raw=new DatabaseSync(file);raw.exec(`PRAGMA user_version=${SCHEMA_VERSION+1}`);raw.close();
  await assert.rejects(migrate(),/DATABASE_NEWER/);
  const check=new DatabaseSync(file);
  assert.equal(check.prepare('PRAGMA user_version').get()!.user_version,SCHEMA_VERSION+1);
  check.exec(`PRAGMA user_version=${SCHEMA_VERSION}`);check.close();
  await migrate();
  assert.deepEqual(get('PRAGMA user_version'),{user_version:SCHEMA_VERSION});
});

test('redémarrage : un autre processus relit utilisateurs, sessions et progression',async()=>{
  await migrate();
  const user=await createSession('bob','b'.repeat(64),Date.now()+86_400_000,()=> 'user-bob');
  await mutate(user.id,s=>{s.events.push({id:'persisted',at:'2026-01-01T00:00:00.000Z',type:'restart',data:{}});});
  await closeDatabase();
  const expression=`import {migrate,sessionUser,learnerStateRows} from './src/server/db-local.ts';await migrate();const rows=learnerStateRows();console.log(JSON.stringify({user:sessionUser('b'.repeat(64),Date.now()),events:rows[0]?.data.events.filter(e=>e.type!=='profile_initialized').map(e=>e.id)}));`;
  const other=child(expression,{FT_NEXT_DB_PATH:file});
  assert.equal(other.status,0,other.stderr);
  assert.deepEqual(JSON.parse(other.stdout),{user:{id:'user-bob',username:'bob',must_change:false},events:['persisted']});
  assert.equal(statSync(file).mode&0o777,0o600,'droits conservés à la réouverture');
});
