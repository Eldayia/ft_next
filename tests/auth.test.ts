import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {startTestServer} from './test-server.js';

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
