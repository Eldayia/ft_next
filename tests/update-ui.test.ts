import assert from 'node:assert/strict';
import {test} from 'node:test';
import {parsePreparedUpdate,safeReleaseUrl} from '../src/ui/update-notice';
import {trackUpdateAction,UpdateCoordinator,type UpdateTransport} from '../src/ui/update-coordination';

function network(){
  const listeners=new Map<string,Parameters<UpdateTransport['listen']>[0]>();
  const members=new Set<string>();
  const reloaded:string[]=[];
  const messages:Array<Parameters<UpdateTransport['post']>[0]>=[];
  let exclusive=false;
  function tab(id:string,timeout=80){
    const transport:UpdateTransport={
      id,
      async register(){members.add(id);},
      async members(){return [...members];},
      async exclusive(work){
        if(exclusive)throw new Error('already updating');
        exclusive=true;
        try{return await work();}finally{exclusive=false;}
      },
      post(message){messages.push(message);for(const [other,listener] of listeners)if(other!==id)queueMicrotask(()=>listener(message));},
      listen(handler){listeners.set(id,handler);return()=>{listeners.delete(id);};},
      async updating(){return exclusive;},
      reload(){reloaded.push(id);},
      close(){listeners.delete(id);members.delete(id);},
    };
    return new UpdateCoordinator(transport,timeout);
  }
  return {tab,members,listeners,reloaded,messages};
}

test('barrière : tous les onglets sont verrouillés et flushés avant apply',async()=>{
  const net=network(),a=net.tab('a'),b=net.tab('b');
  const events:string[]=[];
  a.add({blocked:()=>false,flush:async()=>{assert.equal(a.snapshot(),true);events.push('a');}});
  b.add({blocked:()=>false,flush:async()=>{assert.equal(b.snapshot(),true);events.push('b');}});
  try{
    await Promise.all([a.ready,b.ready]);
    await a.apply(async()=>{
      assert.deepEqual([...events].sort(),['a','b']);
      assert.equal(a.snapshot(),true);assert.equal(b.snapshot(),true);
      a.reload();
    });
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(net.reloaded.sort(),['a','b']);
    assert.equal(a.snapshot(),false);assert.equal(b.snapshot(),false);
  }finally{a.close();b.close();}
});

test('flush refusé dans un autre onglet : aucun apply et libération du verrou',async()=>{
  const net=network(),a=net.tab('a'),b=net.tab('b');
  let applied=false,fail=true;
  b.add({blocked:()=>false,flush:async()=>{if(fail)throw new Error('brouillon non enregistré');}});
  try{
    await Promise.all([a.ready,b.ready]);
    await assert.rejects(a.apply(async()=>{applied=true;}),/brouillon non enregistré/);
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(applied,false);assert.equal(a.snapshot(),false);assert.equal(b.snapshot(),false);
    fail=false;
    await a.apply(async()=>{applied=true;});
    assert.equal(applied,true);
  }finally{a.close();b.close();}
});

test('activité Hard/simulation/action : report avant application',async()=>{
  const net=network(),a=net.tab('a'),b=net.tab('b');
  let flushed=false,applied=false,localFlushed=false;
  a.add({blocked:()=>false,flush:async()=>{localFlushed=true;}});
  b.add({blocked:()=>true,flush:async()=>{flushed=true;}});
  try{
    await Promise.all([a.ready,b.ready]);
    await assert.rejects(a.apply(async()=>{applied=true;}),/Mise à jour reportée/);
    assert.equal(flushed,false);assert.equal(localFlushed,false);assert.equal(applied,false);
  }finally{a.close();b.close();}
});

test('une mutation API déjà en vol empêche apply',async()=>{
  const net=network(),a=net.tab('a');
  const done=trackUpdateAction();
  try{
    await a.ready;
    await assert.rejects(a.apply(async()=>assert.fail('apply interdit')),/reportée/);
  }finally{done();a.close();}
});

test('atelier libre dans un autre onglet : report pour ne pas écraser des brouillons concurrents',async()=>{
  const net=network(),a=net.tab('a'),b=net.tab('b');
  let flushed=false,localFlushed=false;
  a.add({blocked:()=>false,flush:async()=>{localFlushed=true;}});
  b.add({blocked:()=>false,remoteBlocked:()=>true,flush:async()=>{flushed=true;}});
  try{
    await Promise.all([a.ready,b.ready]);
    await assert.rejects(a.apply(async()=>assert.fail('apply interdit')),/atelier est ouvert dans un autre onglet/);
    assert.equal(flushed,false);
    assert.equal(localFlushed,false);
  }finally{a.close();b.close();}
});

test('onglet connu non répondant : timeout borné, pas de faux ACK par expiration',async()=>{
  const net=network(),a=net.tab('a',30);
  net.members.add('frozen-tab');
  try{
    await a.ready;
    await assert.rejects(a.apply(async()=>assert.fail('apply interdit')),/Un onglet ne répond pas/);
    assert.equal(a.snapshot(),false);
    // Recovery only after the transport proves the old tab is closed.
    net.members.delete('frozen-tab');
    await a.apply(async()=>{});
  }finally{a.close();}
});

for(const location of ['initiator','participant'] as const){
  for(const outcome of ['resolve','reject'] as const){
    test(`timeout avec flush différé (${location}, ${outcome}) : aucun apply, verrou jusqu’au règlement réel`,async()=>{
      const net=network(),a=net.tab('a',30),b=net.tab('b');
      const saving=location==='initiator'?a:b;
      let resolveSave:()=>void=()=>{},rejectSave:(error:Error)=>void=()=>{},started:()=>void=()=>{},applied=false;
      const pending=new Promise<void>((resolve,reject)=>{resolveSave=resolve;rejectSave=reject;});
      const reached=new Promise<void>(resolve=>{started=resolve;});
      saving.add({blocked:()=>false,flush:()=>{started();return pending;}});
      try{
        await Promise.all([a.ready,b.ready]);
        const operation=a.apply(async()=>{applied=true;});
        await reached;
        await assert.rejects(operation,/Un onglet ne répond pas/);
        await new Promise(resolve=>setImmediate(resolve));
        assert.equal(applied,false);
        assert.equal(saving.snapshot(),true);
        assert.equal((saving===a?b:a).snapshot(),false);
        const release=net.messages.find(message=>message.type==='release')!;
        // Duplicated release messages must not bypass the pending write.
        net.listeners.get('a')?.(release);net.listeners.get('b')?.(release);
        net.listeners.get('a')?.(release);net.listeners.get('b')?.(release);
        if(location==='participant'&&outcome==='resolve'){
          // Also cross the watchdog interval: the owner's released browser gate is not
          // evidence that this participant's save has finished.
          await new Promise(resolve=>setTimeout(resolve,2100));
        }
        assert.equal(saving.snapshot(),true);
        if(outcome==='resolve')resolveSave();else rejectSave(new Error('sauvegarde tardive refusée'));
        await new Promise(resolve=>setImmediate(resolve));
        assert.equal(a.snapshot(),false);assert.equal(b.snapshot(),false);
        assert.equal(applied,false);
        if(location==='participant'&&outcome==='reject'){
          assert.ok(net.messages.some(message=>message.type==='ack'&&message.error==='sauvegarde tardive refusée'));
        }
      }finally{resolveSave();a.close();b.close();}
    });
  }
}

test('cleanup répété pendant un flush différé : aucun ACK ni notification après fermeture',async()=>{
  const net=network(),a=net.tab('a',30),b=net.tab('b');
  let finish:()=>void=()=>{},started:()=>void=()=>{},notifications=0;
  const pending=new Promise<void>(resolve=>{finish=resolve;});
  const reached=new Promise<void>(resolve=>{started=resolve;});
  b.add({blocked:()=>false,flush:()=>{started();return pending;}});
  try{
    await Promise.all([a.ready,b.ready]);
    b.subscribe(()=>{notifications++;});
    const operation=a.apply(async()=>assert.fail('apply interdit'));
    await reached;await assert.rejects(operation,/Un onglet ne répond pas/);
    const release=net.messages.find(message=>message.type==='release')!;
    const queuedListener=net.listeners.get('b')!;
    b.close();b.close();
    const beforeNotifications=notifications,beforeMessages=net.messages.length;
    queuedListener(release);queuedListener(release);
    finish();
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(notifications,beforeNotifications);
    assert.equal(net.messages.length,beforeMessages);
  }finally{finish();a.close();b.close();}
});

test('échec apply et tentative concurrente : aucune fuite du verrou',async()=>{
  const net=network(),a=net.tab('a'),b=net.tab('b');
  try{
    await Promise.all([a.ready,b.ready]);
    await assert.rejects(a.apply(async()=>{
      await assert.rejects(b.apply(async()=>assert.fail('concurrent apply')),/already updating/);
      throw new Error('serveur refuse');
    }),/serveur refuse/);
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(a.snapshot(),false);assert.equal(b.snapshot(),false);
  }finally{a.close();b.close();}
});

test('abort pendant les acquittements : aucun apply et nettoyage',async()=>{
  const net=network(),a=net.tab('a');
  net.members.add('frozen');
  const controller=new AbortController();
  try{
    await a.ready;
    const operation=a.apply(async()=>assert.fail('apply interdit'),controller.signal);
    setImmediate(()=>controller.abort());
    await assert.rejects(operation,/interrompue/);
    assert.equal(a.snapshot(),false);
  }finally{a.close();}
});

test('lien secondaire : HTTPS sans identifiants, jamais javascript/file/http',()=>{
  assert.equal(safeReleaseUrl('https://github.com/Eldayia/ft_next/releases/tag/v1.2.3'),'https://github.com/Eldayia/ft_next/releases/tag/v1.2.3');
  for(const url of [undefined,'javascript:alert(1)','file:///tmp/update','http://example.org/release','https://user:secret@example.org/'])
    assert.equal(safeReleaseUrl(url),undefined);
});

test('reprise persistée : uniquement jobId et version, jamais la capacité de contrôle',()=>{
  assert.deepEqual(parsePreparedUpdate('{"jobId":"opaque-id","targetVersion":"1.2.3","token":"secret"}'),{jobId:'opaque-id',targetVersion:'1.2.3'});
  for(const value of [null,'{','{}','{"jobId":"","targetVersion":"1.2.3"}','{"jobId":"id","targetVersion":"https://example.org"}'])
    assert.equal(parsePreparedUpdate(value),null);
});
