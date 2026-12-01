import {test, after} from 'node:test';
import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {mkdtempSync, rmSync} from 'node:fs';
import {createServer} from 'node:http';
import type {AddressInfo} from 'node:net';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import {startTestServer} from './test-server.js';
import {auth, identify} from '../src/server/auth.js';
import {all, closeDatabase, migrate, sessionUser, transaction} from '../src/server/db-local.js';

test('auth locale sans mot de passe : blaze, reprise du profil, logout',async()=>{
  const server=await startTestServer();
  const base=server.base;
  const username='qa-'+randomUUID().slice(0,8);
  let cookie='';
  const post=async(path:string,body:unknown)=>{
    const r=await fetch(base+'/api/auth/'+path,{method:'POST',headers:{'Content-Type':'application/json',Cookie:cookie},body:JSON.stringify(body)});
    const c=r.headers.get('set-cookie');if(c)cookie=c.split(';')[0];
    return {status:r.status,data:await r.json()};
  };
  try{
    assert.equal((await post('login',{username:''})).status,400);
    const first=await post('login',{username});
    assert.equal(first.status,200);
    assert.equal(first.data.user.username,username);
    const userId=first.data.user.id;
    const me=await fetch(base+'/api/auth/me',{headers:{Cookie:cookie}});
    assert.equal((await me.json()).user.id,userId);
    await post('logout',{});
    const second=await post('login',{username});
    assert.equal(second.data.user.id,userId);
  }finally{
    await server.close();
  }
});

// Même routeur que le serveur réel, monté en processus sur une base SQLite jetable.
const previous=process.env.FT_NEXT_DB_PATH;
const scratch=mkdtempSync(path.join(os.tmpdir(),'ft-next-auth-'));
const file=path.join(scratch,'ft-next.db');
after(async()=>{await closeDatabase();if(previous===undefined)delete process.env.FT_NEXT_DB_PATH;else process.env.FT_NEXT_DB_PATH=previous;rmSync(scratch,{recursive:true,force:true});});
const digest=(token:string)=>createHash('sha256').update(token).digest('hex');
async function startAuthApp(){
  process.env.FT_NEXT_DB_PATH=file;
  await closeDatabase();rmSync(file,{force:true});
  await migrate();
  const app=express();app.use(express.json());app.use('/api',identify);app.use('/api/auth',auth);
  const server=createServer(app);
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base=`http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post=async(route:string,cookie:string,body:unknown)=>{
    const r=await fetch(base+'/api/auth/'+route,{method:'POST',headers:{'Content-Type':'application/json',Cookie:cookie},body:JSON.stringify(body)});
    const set=r.headers.get('set-cookie');
    return {status:r.status,data:await r.json(),cookie:set?set.split(';')[0]:''};
  };
  const me=async(cookie:string)=>{const r=await fetch(base+'/api/auth/me',{headers:{Cookie:cookie}});return {data:await r.json(),cookie:r.headers.get('set-cookie')};};
  return {post,me,close:()=>new Promise<void>(resolve=>server.close(()=>resolve()))};
}

test('sessions SQLite : création, renouvellement sur /me, expiration, logout et persistance après redémarrage',async()=>{
  const app=await startAuthApp();
  try{
    const first=await app.post('login','',{username:'  alice  '});
    assert.equal(first.status,200);
    assert.deepEqual(first.data.user,{id:first.data.user.id,username:'alice',must_change:false});
    assert.match(first.cookie,/^next_session=[a-f0-9]{64}$/);
    const renewed=await app.me(first.cookie);
    assert.equal(renewed.data.user.username,'alice');
    assert.match(renewed.cookie??'',/Max-Age=31536000/,'la session se prolonge à chaque ouverture');
    // Session expirée : ignorée, sans renouvellement.
    const token=first.cookie.slice('next_session='.length);
    await transaction(db=>db.run('UPDATE auth_sessions SET expires_at=? WHERE token_hash=?',Date.now()-1,digest(token)));
    const expired=await app.me(first.cookie);
    assert.deepEqual(expired.data,{user:null});
    assert.equal(expired.cookie,null);
    assert.equal(sessionUser(digest(token),Date.now()),null);
    // Nouvelle connexion : même utilisateur, nouveau jeton ; la déconnexion invalide ce jeton seulement.
    const second=await app.post('login','',{username:'alice'});
    assert.equal(second.data.user.id,first.data.user.id);
    assert.equal((await app.post('logout',second.cookie,{})).status,200);
    assert.deepEqual((await app.me(second.cookie)).data,{user:null});
    assert.equal(sessionUser(digest(second.cookie.slice(13)),Date.now()),null,'jeton supprimé');
    // Redémarrage (fermeture puis réouverture de la base) : utilisateur et session active persistent.
    const third=await app.post('login','',{username:'alice'});
    await closeDatabase();await migrate();
    assert.equal((await app.me(third.cookie)).data.user.id,first.data.user.id);
    assert.equal(all<{n:number}>('SELECT count(*) AS n FROM users')[0].n,1);
    assert.equal(all<{n:number}>('SELECT count(*) AS n FROM auth_sessions WHERE expires_at > ?',Date.now())[0].n,1,'une seule session encore valide');
    assert.equal((await app.post('login','',{username:'x'.repeat(33)})).status,400);
    assert.equal((await app.post('login','',{username:'bad\x1fname'})).status,400);
  }finally{
    await app.close();
  }
});

test('connexions concurrentes sur un nouveau blaze : un seul utilisateur, une session par jeton',async()=>{
  const app=await startAuthApp();
  try{
    const results=await Promise.all(Array.from({length:12},()=>app.post('login','',{username:'bob'})));
    assert.ok(results.every(r=>r.status===200));
    assert.equal(new Set(results.map(r=>r.data.user.id)).size,1);
    assert.equal(new Set(results.map(r=>r.cookie)).size,12);
    assert.equal(all<{n:number}>('SELECT count(*) AS n FROM users')[0].n,1);
    assert.equal(all<{n:number}>('SELECT count(*) AS n FROM auth_sessions')[0].n,12);
    for(const r of results)assert.equal((await app.me(r.cookie)).data.user.username,'bob');
  }finally{
    await app.close();
  }
});
