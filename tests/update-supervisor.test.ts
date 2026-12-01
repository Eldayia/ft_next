import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {spawn, spawnSync} from 'node:child_process';
import {createServer} from 'node:net';
import {pathToFileURL} from 'node:url';
import {mkdtemp, mkdir, writeFile, rm, readFile, realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import path from 'node:path';
const {acquireSupervisorLock, buildSupervisorArguments, createUpdateCoordinator, resolveSupervisorPort} =
  await import(new URL('../scripts/supervisor.mjs', import.meta.url).href);
const {runBootstrap} = await import(new URL('../bootstrap.mjs', import.meta.url).href);
const {waitForSupervisorExit} = await import(new URL('../scripts/update-helper.mjs', import.meta.url).href);
const jobId = 'a'.repeat(32);
class FakeChild extends EventEmitter {
  connected = true;
  exitCode: number | null = null;
  signalCode: string | null = null;
  pid = 12345;
  messages: any[] = [];
  send(message: any) {
    this.messages.push(message);
    if (message.type === 'shutdown') { this.exitCode = 0; this.emit('exit', 0); }
  }
  kill() { this.exitCode = 0; this.emit('exit', 0); return true; }
  disconnect() { this.connected = false; this.emit('disconnect'); }
  unref() {}
}
// Resolve the real scratch root: macOS exposes its per-user tmpdir under the
// /var -> /private/var link, while the supervisor canonicalizes installation
// paths by realpath for lock ownership and process identity checks.
const temporary = async () => {
  const parent = tmpdir();
  await mkdir(parent, {recursive: true});
  return mkdtemp(path.join(await realpath(parent), 'ft-next-supervisor-'));
};
test('supervisor port follows documented precedence and rejects invalid values', () => {
  assert.equal(resolveSupervisorPort({}), 4318);
  assert.equal(resolveSupervisorPort({NEXT_PORT: '5000', FT_NEXT_PORT: '5001'}), 5001);
  for (const port of ['0', '-1', '65536', 'NaN', '4.5']) assert.throws(() => resolveSupervisorPort({FT_NEXT_PORT: port}));
});
test('exit wait rejects invalid PIDs and treats a still-live/reused PID as timeout, never as permission', async () => {
  for (const pid of [0, -1, NaN, 1.5, 0x80000000, process.pid])
    await assert.rejects(waitForSupervisorExit(pid, {timeoutMs: 20}), /INVALID_SUPERVISOR_PID/);
  const owned = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], {stdio: 'ignore'});
  try {
    await assert.rejects(waitForSupervisorExit(owned.pid, {timeoutMs: 30, pollMs: 5}), /SUPERVISOR_EXIT_TIMEOUT/);
    assert.equal(owned.exitCode, null);
    process.kill(owned.pid!, 0);
  } finally {
    const exited = new Promise(resolve => owned.once('exit', resolve));
    owned.kill(); await exited;
  }
});
test('Windows launch argv: services run runtime-services.mjs directly; the dev server keeps a file URL --import', () => {
  const root = String.raw`C:\Ft Next été 漢字`;
  const expected = 'file:///C:/Ft%20Next%20%C3%A9t%C3%A9%20%E6%BC%A2%E5%AD%97/node_modules/tsx/dist/loader.mjs';
  // Storage preparation is plain MJS: a native script path, no loader, no URL.
  assert.deepEqual(buildSupervisorArguments(root, 'services', 'win32'),
    [String.raw`C:\Ft Next été 漢字\scripts\runtime-services.mjs`]);
  assert.deepEqual(buildSupervisorArguments('/ft next été', 'services', 'linux'),
    ['/ft next été/scripts/runtime-services.mjs']);
  // A packaged build runs directly; the development fallback keeps the file URL encoding.
  assert.deepEqual(buildSupervisorArguments(root, 'server', 'win32', () => true),
    [String.raw`C:\Ft Next été 漢字\dist\server\index.js`]);
  assert.deepEqual(buildSupervisorArguments(root, 'server', 'win32', () => false),
    ['--import', expected, String.raw`C:\Ft Next été 漢字\src\server\index.ts`]);
  assert.deepEqual(buildSupervisorArguments('/ft next été', 'server', 'linux', () => false),
    ['--import', 'file:///ft%20next%20%C3%A9t%C3%A9/node_modules/tsx/dist/loader.mjs', '/ft next été/src/server/index.ts']);
});
test('Node rejects c: module specifiers but accepts a real file URL with spaces/Unicode', async () => {
  const root = await temporary();
  try {
    const loader = path.join(root, 'loader été 漢字.mjs');
    await writeFile(loader, '// fixture import\n');
    const bad = spawnSync(process.execPath, ['--import', String.raw`C:\Ft Next été\loader.mjs`, '--eval', ''], {encoding: 'utf8'});
    assert.notEqual(bad.status, 0);
    assert.match(bad.stderr, /ERR_UNSUPPORTED_ESM_URL_SCHEME/);
    const good = spawnSync(process.execPath, ['--import', pathToFileURL(loader).href, '--eval', ''], {encoding: 'utf8'});
    assert.equal(good.status, 0, good.stderr);
  } finally { await rm(root, {recursive: true, force: true}); }
});
test('real runSupervisor: services run directly without a loader; the dev server falls back to a tsx file URL --import', {timeout: 30_000}, async () => {
  const directory = await temporary(), root = path.join(directory, 'application été 漢字');
  const listener = createServer();
  await new Promise<void>(resolve => listener.listen(0, '127.0.0.1', resolve));
  const address = listener.address();
  if (!address || typeof address === 'string') throw new Error('No port');
  const port = address.port;
  await new Promise<void>(resolve => listener.close(() => resolve()));
  let supervisor: ReturnType<typeof spawn> | undefined;
  try {
    const files: Record<string, string> = {
      'package.json': '{"name":"ft_next","version":"0.1.0","type":"module"}',
      'node_modules/tsx/dist/loader.mjs': '// no-op test preload; Node 22+ reads JS-compatible .ts\n',
      'scripts/runtime-services.mjs': `import {writeFileSync} from 'node:fs';
writeFileSync('.local/services-argv.json',JSON.stringify({execArgv:process.execArgv,argv:process.argv}));`,
      'src/server/index.ts': `
import http from 'node:http';
import {writeFile} from 'node:fs/promises';
await writeFile('.local/server-argv.json',JSON.stringify(process.execArgv));
const server=http.createServer((req,res)=>{
 res.setHeader('Content-Type','application/json');
 res.end(JSON.stringify({app:'Ft_Next',status:'ok',instanceId:process.env.FT_NEXT_INSTANCE_ID}));
});
server.listen(Number(process.env.FT_NEXT_PORT),'127.0.0.1');
process.on('message',m=>{if(m?.type==='shutdown')server.close(()=>process.exit(0))});`,
    };
    for (const [relative, value] of Object.entries(files)) {
      await mkdir(path.dirname(path.join(root, relative)), {recursive: true});
      await writeFile(path.join(root, relative), value);
    }
    const harness = path.join(directory, 'default-argv-harness.mjs');
    await writeFile(harness, `
import {runSupervisor} from ${JSON.stringify(new URL('../scripts/supervisor.mjs', import.meta.url).href)};
await runSupervisor({detach:false,installRoot:process.argv[2],openBrowser:()=>{}});`);
    supervisor = spawn(process.execPath, [harness, root], {cwd: root,
      env: {...process.env, FT_NEXT_PORT: String(port)}, stdio: ['ignore', 'pipe', 'pipe', 'ipc']});
    let errors = ''; supervisor.stderr!.on('data', data => { errors += data; });
    const completed = new Promise<number | null>((resolve, reject) => {
      supervisor!.once('exit', resolve); supervisor!.once('error', reject);
    });
    let ready = false;
    for (let i = 0; i < 100 && !ready; i++) {
      try { ready = (await fetch(`http://127.0.0.1:${port}/api/health`, {signal: AbortSignal.timeout(200)})).ok; } catch {}
      if (!ready) await delay(50);
    }
    assert.equal(ready, true, errors);
    // Storage preparation is plain MJS: executed directly, no --import loader.
    const servicesArgv = JSON.parse(await readFile(path.join(root, '.local', 'services-argv.json'), 'utf8'));
    assert.deepEqual(servicesArgv.execArgv, []);
    assert.equal(servicesArgv.argv.at(-1), path.join(root, 'scripts', 'runtime-services.mjs'));
    // Without a packaged build, the dev server keeps the tsx file URL --import.
    const uri = pathToFileURL(path.join(root, 'node_modules', 'tsx', 'dist', 'loader.mjs')).href;
    assert.deepEqual(JSON.parse(await readFile(path.join(root, '.local', 'server-argv.json'), 'utf8')), ['--import', uri]);
    supervisor.send!({type: 'supervisor-stop'});
    assert.equal(await completed, 0, errors);
  } finally {
    if (supervisor?.connected) supervisor.send!({type: 'supervisor-stop'});
    await delay(100); supervisor?.kill();
    await rm(directory, {recursive: true, force: true});
  }
});
test('supervisor lock refuses a live owner and is released idempotently', async () => {
  const root = await temporary();
  try {
    const release = await acquireSupervisorLock(root);
    await assert.rejects(acquireSupervisorLock(root), /BUSY/);
    await release(); await release();
    const second = await acquireSupervisorLock(root); await second();
  } finally { await rm(root, {recursive: true, force: true}); }
});
test('a concurrent real process cannot acquire the installation supervisor lock', async () => {
  const root = await temporary(), release = await acquireSupervisorLock(root);
  try {
    const url = new URL('../scripts/supervisor.mjs', import.meta.url).href;
    const script = `import {acquireSupervisorLock} from ${JSON.stringify(url)};
try{await acquireSupervisorLock(process.argv[1]);process.exitCode=2}
catch(e){if(e.message==='INSTALLATION_BUSY')process.exitCode=17;else throw e}`;
    const code = await new Promise<number | null>((resolve, reject) => {
      const child = spawn(process.execPath, ['--input-type=module', '-e', script, root], {stdio: 'pipe'});
      let stderr = ''; child.stderr.on('data', data => { stderr += data; });
      child.once('error', reject); child.once('exit', code => code === 17 ? resolve(code) : reject(new Error(stderr)));
    });
    assert.equal(code, 17);
  } finally { await release(); await rm(root, {recursive: true, force: true}); }
});
test('incomplete or malformed lock is fail-closed', async () => {
  const root = await temporary();
  try {
    const directory = path.join(root, '.local/supervisor.lock');
    await mkdir(directory, {recursive: true});
    await assert.rejects(acquireSupervisorLock(root));
    await writeFile(path.join(directory, 'owner.json'), '{"pid":-1,"token":"x"}');
    await assert.rejects(acquireSupervisorLock(root), /BUSY/);
  } finally { await rm(root, {recursive: true, force: true}); }
});
test('update waits for matching quiescent, launches helper and releases lock before apply', async () => {
  const server = new FakeChild(), helper = new FakeChild(), events: string[] = [];
  const coordinator = createUpdateCoordinator({
    installRoot: '/unused', server,
    prepare: async () => { events.push('prepare'); return {node: 'private-node', helper: 'private-helper'}; },
    cancel: async () => { throw new Error('unexpected cancel'); },
    releaseLock: async () => { events.push('unlock'); },
    launchHelper: () => { events.push('helper'); queueMicrotask(() => helper.emit('message', {type: 'helper-ready'})); return helper; },
    onHandoff: () => events.push('handed-off'),
  });
  try {
    await coordinator.handleMessage({type: 'update-apply', jobId});
    assert.deepEqual(server.messages, [{type: 'update-drain', jobId}]);
    await coordinator.handleMessage({type: 'quiescent', jobId: 'b'.repeat(32)});
    assert.deepEqual(events, ['prepare']);
    await coordinator.handleMessage({type: 'quiescent', jobId});
    assert.deepEqual(events, ['prepare', 'helper', 'unlock', 'handed-off']);
    assert.deepEqual(helper.messages, [{type: 'helper-apply', supervisorPid: process.pid}]);
    assert.equal(helper.connected, false);
    assert.equal(coordinator.handedOff, true);
  } finally { coordinator.dispose(); }
});
test('drain timeout aborts durably and reopens lifecycle without killing the server', async () => {
  const server = new FakeChild(), cancelled: unknown[] = [];
  const coordinator = createUpdateCoordinator({
    installRoot: '/unused', server, drainTimeoutMs: 10,
    prepare: async () => ({node: 'private-node', helper: 'private-helper'}),
    cancel: async (...args: unknown[]) => cancelled.push(args),
    releaseLock: async () => { throw new Error('must retain lock'); },
    launchHelper: () => { throw new Error('must not launch'); },
  });
  try {
    await coordinator.handleMessage({type: 'update-apply', jobId});
    await delay(40);
    assert.deepEqual(cancelled, [['/unused', jobId, 'UPDATE_DRAIN_TIMEOUT']]);
    assert.deepEqual(server.messages.at(-1), {type: 'update-abort', jobId, errorCode: 'UPDATE_DRAIN_TIMEOUT'});
    assert.equal(server.exitCode, null);
    assert.equal(coordinator.applying, false);
  } finally { coordinator.dispose(); }
});
test('bad jobs/duplicate apply never reach helper or transmit paths', async () => {
  const server = new FakeChild();
  let calls = 0;
  const coordinator = createUpdateCoordinator({
    installRoot: '/unused', server, prepare: async () => { calls++; return {node: '', helper: ''}; },
    cancel: async () => {}, releaseLock: async () => {},
  });
  try {
    await assert.rejects(coordinator.handleMessage({type: 'update-apply', jobId: '../../root'}), /INVALID_JOB_ID/);
    await coordinator.handleMessage({type: 'update-apply', jobId});
    await coordinator.handleMessage({type: 'update-apply', jobId: 'b'.repeat(32)});
    assert.equal(calls, 1);
    assert.equal(server.messages.at(-1).errorCode, 'UPDATE_BUSY');
    await coordinator.abort('UPDATE_CANCELLED');
  } finally { coordinator.dispose(); }
});
test('restart-old requires the prepared job and never launches a helper', async () => {
  const server = new FakeChild(), events: string[] = [];
  const coordinator = createUpdateCoordinator({
    installRoot: '/unused', server,
    prepare: async () => ({node: '', helper: ''}),
    cancel: async (_root: string, id: string, errorCode: string) => events.push(`${id}:${errorCode}`),
    releaseLock: async () => {}, launchHelper: () => { throw new Error('Must not launch'); },
    onRestartOld: () => events.push('restart'),
  });
  try {
    await coordinator.handleMessage({type: 'update-restart-old', jobId});
    assert.equal(events.length, 0);
    await coordinator.handleMessage({type: 'update-apply', jobId});
    await coordinator.handleMessage({type: 'update-restart-old', jobId: 'b'.repeat(32)});
    assert.equal(events.length, 0);
    await coordinator.handleMessage({type: 'update-restart-old', jobId});
    assert.deepEqual(events, [`${jobId}:UPDATE_OLD_RESTART_REQUIRED`, 'restart']);
    assert.equal(server.exitCode, 0);
    assert.equal(coordinator.handedOff, false);
  } finally { coordinator.dispose(); }
});
test('bootstrap does not auto-adopt a Git checkout', async () => {
  const root = await temporary();
  try {
    await mkdir(path.join(root, '.git'));
    await assert.rejects(runBootstrap(root), /UNSUPPORTED_INSTALLATION/);
  } finally { await rm(root, {recursive: true, force: true}); }
});
test('bootstrap refuses recovery while a live helper owns the installation', async () => {
  const root = await temporary();
  try {
    await mkdir(path.join(root, '.local/updates'), {recursive: true});
    await mkdir(path.join(root, '.local/updater.lock'));
    await writeFile(path.join(root, '.local/updates/recovery.json'), JSON.stringify({schema: 1, jobId}));
    await writeFile(path.join(root, '.local/updater.lock/owner.json'), JSON.stringify({pid: process.pid, token: 'test'}));
    await assert.rejects(runBootstrap(root), /INSTALLATION_BUSY/);
  } finally { await rm(root, {recursive: true, force: true}); }
});
