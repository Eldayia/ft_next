import {test} from 'node:test';
import assert from 'node:assert/strict';
import {api} from '../src/ui/api.js';

test('api distingue les erreurs réseau des erreurs HTTP',async()=>{
  const original=globalThis.fetch;
  try{
    globalThis.fetch=async()=>{throw new TypeError('offline');};
    await assert.rejects(api('/auth/me'),/momentanément injoignable/);

    globalThis.fetch=async()=>new Response(JSON.stringify({error:'Refusé.'}),{status:503});
    await assert.rejects(api('/auth/me'),/Refusé/);

    globalThis.fetch=async()=>new Response('indisponible',{status:503});
    await assert.rejects(api('/auth/me'),/erreur \(503\)/);
  }finally{
    globalThis.fetch=original;
  }
});
