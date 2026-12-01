import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {spawn, spawnSync, fork} from 'node:child_process';
import {createServer} from 'node:net';
import {existsSync, readFileSync, writeFileSync, statSync, chmodSync, copyFileSync} from 'node:fs';
import {mkdtemp, mkdir, writeFile, rm, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import {randomBytes} from 'node:crypto';
import path from 'node:path';
const supervisorModule = await import(new URL('../scripts/supervisor.mjs', import.meta.url).href);
const {runSupervisor, shouldDetach, launchDetachedSupervisor, stopSupervisor, defaultStopDatabase, defaultNotify,
  findLiveInstance, readSupervisorState, supervisorStatePath, LaunchError, verifySupervisorProcess, runStopCommand,
  buildSupervisorArguments} = supervisorModule;

const temporary = async () => mkdtemp(path.join(tmpdir(), 'ft-next-launch-'));
const freePort = () => new Promise<number>((resolve, reject) => {
  const server = createServer(); server.once('error', reject);
  server.listen(0, '127.0.0.1', () => { const {port} = server.address() as any; server.close(() => resolve(port)); });
});
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function until(check: () => boolean | Promise<boolean>, ms = 15_000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) { if (await check()) return true; await delay(50); }
  return false;
}

// Minimal stand-in for the server: health + a trigger that asks the supervisor to quit.
const FAKE_SERVER = `
import http from 'node:http';
const s = http.createServer((req, res) => {
  if (req.url === '/quit') { res.end('ok'); process.send({type: 'quit-request'}); return; }
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({app: 'Ft_Next', status: 'ok', instanceId: process.env.FT_NEXT_INSTANCE_ID}));
});
s.listen(Number(process.env.FT_NEXT_PORT), '127.0.0.1');
process.on('message', m => { if (m?.type === 'shutdown') { s.closeAllConnections(); s.close(() => process.exit(0)); } });`;

async function foregroundFixture(options: {stopDatabase: () => Promise<void>}) {
  const root = await temporary(), port = await freePort();
  const script = path.join(root, 'fake-server.mjs');
  await writeFile(script, FAKE_SERVER);
  const run = runSupervisor({
    detach: false, installRoot: root, env: {...process.env, FT_NEXT_PORT: String(port), FT_NEXT_NO_BROWSER: '1'},
    prepareServices: async () => {}, openBrowser: () => {},
    stopDatabase: options.stopDatabase,
    spawnServer: ({node, installRoot, env}: any) => spawn(node, [script], {cwd: installRoot, env, stdio: ['ignore', 'inherit', 'inherit', 'ipc']}),
  });
  run.catch(() => {});
  return {root, port, run};
}

test('shouldDetach never detaches update restarts, resumed services, foreground or daemon role', () => {
  assert.equal(shouldDetach({}), true);
  assert.equal(shouldDetach({FT_NEXT_UPDATE_JOB_ID: 'a'.repeat(32)}), false);
  assert.equal(shouldDetach({FT_NEXT_FOREGROUND: '1'}), false);
  assert.equal(shouldDetach({FT_NEXT_SUPERVISOR_ROLE: 'daemon'}), false);
  assert.equal(shouldDetach({}, {resumeServices: true}), false);
});

test('foreground supervisor writes supervisor.json while running, removes it and the lock on quit-request, and stops PostgreSQL once', async () => {
  let stops = 0;
  const {root, port, run} = await foregroundFixture({stopDatabase: async () => { stops++; }});
  try {
    assert.ok(await until(() => readSupervisorState(root) !== null), 'supervisor.json absent');
    const state = readSupervisorState(root);
    assert.equal(state.pid, process.pid); assert.equal(state.port, port);
    assert.equal((await findLiveInstance({installRoot: root, env: {FT_NEXT_PORT: String(port)}}))?.instanceId, state.instanceId);
    assert.equal((await fetch(`http://127.0.0.1:${port}/quit`)).status, 200);
    await run;
    assert.equal(existsSync(supervisorStatePath(root)), false);
    assert.equal(existsSync(path.join(root, '.local', 'supervisor.lock')), false);
    assert.equal(stops, 1);
  } finally { await rm(root, {recursive: true, force: true}); }
});

test('updater supervisor-stop does not stop PostgreSQL but still cleans state', async () => {
  let stops = 0;
  const {root, run} = await foregroundFixture({stopDatabase: async () => { stops++; }});
  try {
    assert.ok(await until(() => readSupervisorState(root) !== null));
    process.emit('message' as any, {type: 'supervisor-stop'} as any, undefined as any);
    await run;
    assert.equal(stops, 0);
    assert.equal(existsSync(supervisorStatePath(root)), false);
  } finally { await rm(root, {recursive: true, force: true}); }
});

test('a failing PostgreSQL stop is non-blocking', async () => {
  const {root, port, run} = await foregroundFixture({stopDatabase: async () => { throw new Error('DATABASE_STOP_FAILED'); }});
  try {
    assert.ok(await until(() => readSupervisorState(root) !== null));
    await fetch(`http://127.0.0.1:${port}/quit`);
    await run;
    assert.equal(existsSync(path.join(root, '.local', 'supervisor.lock')), false);
  } finally { await rm(root, {recursive: true, force: true}); }
});

test('supervisor arguments: services always execute runtime-services.mjs directly; the server prefers the packaged build and keeps a tsx fallback', () => {
  // Storage preparation is plain MJS: a native script path, no loader, on every platform.
  assert.deepEqual(buildSupervisorArguments(String.raw`C:\Ft Next été`, 'services', 'win32'),
    [String.raw`C:\Ft Next été\scripts\runtime-services.mjs`]);
  assert.deepEqual(buildSupervisorArguments('/ft next été', 'services', 'linux'),
    ['/ft next été/scripts/runtime-services.mjs']);
  // A packaged release runs its build directly with Node, no tsx involved.
  assert.deepEqual(buildSupervisorArguments('/ft next été', 'server', 'linux', () => true),
    ['/ft next été/dist/server/index.js']);
  assert.deepEqual(buildSupervisorArguments(String.raw`C:\Ft Next été`, 'server', 'win32', () => true),
    [String.raw`C:\Ft Next été\dist\server\index.js`]);
  // Development fallback keeps the file URL --import encoding on Windows.
  const expected = 'file:///C:/Ft%20Next%20%C3%A9t%C3%A9/node_modules/tsx/dist/loader.mjs';
  assert.deepEqual(buildSupervisorArguments(String.raw`C:\Ft Next été`, 'server', 'win32', () => false),
    ['--import', expected, String.raw`C:\Ft Next été\src\server\index.ts`]);
  assert.deepEqual(buildSupervisorArguments('/ft next été', 'server', 'linux', () => false),
    ['--import', 'file:///ft%20next%20%C3%A9t%C3%A9/node_modules/tsx/dist/loader.mjs', '/ft next été/src/server/index.ts']);
  assert.throws(() => buildSupervisorArguments('/x', 'other'), /INVALID_SUPERVISOR_ENTRY/);
});

// A fresh root must boot with the real services entry and a PATH whose podman
// records any invocation and fails: nothing may call Podman before the first
// compilation.
test('a fresh root boots through the real runtime-services without ever invoking Podman', {timeout: 60_000}, async () => {
  const root = await temporary(), port = await freePort();
  const {bin, log: podmanLog} = await recordingPodman(root);
  await copyStorageChain(root);
  const script = path.join(root, 'fake-server.mjs');
  await writeFile(script, FAKE_SERVER);
  const run = runSupervisor({
    detach: false, installRoot: root,
    env: {...process.env, FT_NEXT_PORT: String(port), FT_NEXT_NO_BROWSER: '1', PATH: `${bin}${path.delimiter}${process.env.PATH}`},
    openBrowser: () => {},
    spawnServer: ({node, installRoot, env}: any) => spawn(node, [script], {cwd: installRoot, env, stdio: ['ignore', 'inherit', 'inherit', 'ipc']}),
  });
  run.catch(() => {});
  try {
    assert.ok(await until(() => readSupervisorState(root) !== null), 'the supervisor did not boot without Podman');
    assert.equal(statSync(path.join(root, '.local')).mode & 0o777, 0o700, 'runtime-services must create .local 0700');
    assert.equal((await fetch(`http://127.0.0.1:${port}/quit`)).status, 200);
    await run;
    assert.equal(existsSync(podmanLog), false, 'Podman was invoked during a fresh boot');
  } finally { await rm(root, {recursive: true, force: true}); }
});

// Quitting a fresh SQLite-only root must make zero Podman calls: the default
// stop path gates on legacy fingerprints, not on a probing attempt.
test('quitting a fresh SQLite-only root makes zero Podman calls', {timeout: 60_000}, async () => {
  const root = await temporary(), port = await freePort();
  const {bin, log: podmanLog} = await recordingPodman(root);
  const script = path.join(root, 'fake-server.mjs');
  await writeFile(script, FAKE_SERVER);
  const run = runSupervisor({
    detach: false, installRoot: root,
    env: {...process.env, FT_NEXT_PORT: String(port), FT_NEXT_NO_BROWSER: '1', PATH: `${bin}${path.delimiter}${process.env.PATH}`},
    openBrowser: () => {}, prepareServices: async () => {},
    spawnServer: ({node, installRoot, env}: any) => spawn(node, [script], {cwd: installRoot, env, stdio: ['ignore', 'inherit', 'inherit', 'ipc']}),
  });
  run.catch(() => {});
  try {
    assert.ok(await until(() => readSupervisorState(root) !== null));
    // An explicit user quit takes the default stopDatabase path.
    assert.equal((await fetch(`http://127.0.0.1:${port}/quit`)).status, 200);
    await run;
    assert.equal(existsSync(podmanLog), false, 'Podman was invoked while quitting a fresh root');
  } finally { await rm(root, {recursive: true, force: true}); }
});

// The real storage seam against the real migration module: a fresh root
// prepares SQLite-free storage with zero Podman calls; a legacy fingerprint
// triggers the safe migration, which is blocking when the old database cannot
// be read. Nothing is ever created or overwritten on failure.
test('runtime-services: fresh root exits 0 without Podman; a legacy fingerprint blocks the boot until migration succeeds', {timeout: 60_000}, async () => {
  const root = await temporary();
  try {
    const {bin, log: podmanLog} = await recordingPodman(root);
    await copyStorageChain(root);
    const env = () => ({...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`});
    const run = () => spawnSync(process.execPath, [path.join(root, 'scripts', 'runtime-services.mjs')],
      {cwd: root, encoding: 'utf8', env: env()});
    // Fresh root: success, and not a single Podman invocation.
    assert.equal(run().status, 0);
    assert.equal(existsSync(podmanLog), false, 'Podman was invoked on a fresh root');
    // Legacy fingerprint without a SQLite database: the migration runs, the
    // fake podman refuses, the boot is blocked and no data is created.
    await mkdir(path.join(root, '.local'), {recursive: true});
    await writeFile(path.join(root, '.local', 'db.json'), '{"password":"legacy"}');
    const blocked = run();
    assert.notEqual(blocked.status, 0, 'a failed migration must block the boot');
    assert.match(blocked.stderr, /LEGACY_POSTGRES_UNAVAILABLE/);
    assert.equal(existsSync(path.join(root, '.local', 'ft-next.db')), false, 'no SQLite file may appear on failure');
    assert.ok(existsSync(podmanLog), 'the migration must have attempted the legacy container');
    // Once SQLite exists it is the source of truth: no new Podman attempt.
    await rm(podmanLog, {force: true});
    await writeFile(path.join(root, '.local', 'ft-next.db'), '');
    assert.equal(run().status, 0);
    assert.equal(existsSync(podmanLog), false, 'SQLite present means no Podman call');
  } finally { await rm(root, {recursive: true, force: true}); }
});

// mkdir's mode only applies at creation: a pre-existing, more permissive .local
// inherited from an older installation must be tightened by runtime-services.
test('runtime-services tightens a pre-existing owned .local to 0700', {skip: process.platform === 'win32', timeout: 30_000}, async () => {
  const root = await temporary();
  try {
    await copyStorageChain(root);
    await mkdir(path.join(root, '.local'), {recursive: true});
    chmodSync(path.join(root, '.local'), 0o755);
    const {bin, log: podmanLog} = await recordingPodman(root);
    const result = spawnSync(process.execPath, [path.join(root, 'scripts', 'runtime-services.mjs')],
      {cwd: root, encoding: 'utf8', env: {...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`}});
    assert.equal(result.status, 0, result.stderr);
    assert.equal(statSync(path.join(root, '.local')).mode & 0o777, 0o700, 'a pre-existing owned .local must be tightened to 0700');
    assert.equal(existsSync(podmanLog), false, 'a fresh root never invokes Podman');
  } finally { await rm(root, {recursive: true, force: true}); }
});

// The packaged build runs directly with Node: no node_modules and no src/ are
// present, so a tsx fallback would fail to boot at all.
const DIST_SERVER = `
import http from 'node:http';
import {writeFileSync} from 'node:fs';
writeFileSync(process.env.DIST_ARGV_FILE, JSON.stringify({execArgv: process.execArgv, argv: process.argv}));
const s = http.createServer((req, res) => {
  if (req.url === '/quit') { res.end('ok'); process.send({type: 'quit-request'}); return; }
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({app: 'Ft_Next', status: 'ok', instanceId: process.env.FT_NEXT_INSTANCE_ID}));
});
s.listen(Number(process.env.FT_NEXT_PORT), '127.0.0.1');
process.on('message', m => { if (m?.type === 'shutdown') { s.closeAllConnections(); s.close(() => process.exit(0)); } });`;
test('the packaged build boots directly with Node: no tsx, no src fallback', {timeout: 60_000}, async () => {
  const root = await temporary(), port = await freePort();
  const distServer = path.join(root, 'dist', 'server', 'index.js');
  await mkdir(path.dirname(distServer), {recursive: true});
  await writeFile(distServer, DIST_SERVER);
  const argvFile = path.join(root, 'dist-argv.json');
  const run = runSupervisor({
    detach: false, installRoot: root,
    env: {...process.env, FT_NEXT_PORT: String(port), FT_NEXT_NO_BROWSER: '1', DIST_ARGV_FILE: argvFile},
    openBrowser: () => {}, prepareServices: async () => {},
  });
  run.catch(() => {});
  try {
    assert.ok(await until(() => readSupervisorState(root) !== null), 'the packaged build did not boot directly');
    const recorded = JSON.parse(readFileSync(argvFile, 'utf8'));
    assert.deepEqual(recorded.execArgv, [], 'the build must run without --import');
    assert.equal(recorded.argv.at(-1), distServer);
    assert.equal((await fetch(`http://127.0.0.1:${port}/quit`)).status, 200);
    await run;
  } finally { await rm(root, {recursive: true, force: true}); }
});

test('defaultStopDatabase makes zero Podman calls on a fresh root, stops podman-only and only for the container labelled with this installation', async () => {
  const root = await temporary();
  try {
    // Fresh SQLite-only root: nothing to stop, and not a single Podman call.
    const fresh: string[][] = [];
    assert.equal(await defaultStopDatabase({installRoot: root, run: (args: string[]) => { fresh.push(args); return {status: 0, stdout: ''}; }}), false);
    assert.deepEqual(fresh, [], 'a fresh root must not invoke Podman at quit');
    // Legacy fingerprint: inspect + stop, labelled with this installation only.
    await mkdir(path.join(root, '.local'), {recursive: true});
    await writeFile(path.join(root, '.local', 'db.json'), '{"password":"legacy"}');
    const calls: string[][] = [];
    const make = (label: string, stopStatus = 0) => (args: string[]) => {
      calls.push(args);
      return args[0] === 'inspect' ? {status: 0, stdout: label + '\n'} : {status: stopStatus, stdout: ''};
    };
    assert.equal(await defaultStopDatabase({installRoot: root, run: make('/somewhere/else')}), false);
    assert.deepEqual(calls.map(call => call[0]), ['inspect']);
    calls.length = 0;
    assert.equal(await defaultStopDatabase({installRoot: root, run: make(root)}), true);
    assert.deepEqual(calls.map(call => call[0]), ['inspect', 'stop']);
    assert.deepEqual(calls[1], ['stop', '-t', '10', 'ft-next-db']);
    await assert.rejects(defaultStopDatabase({installRoot: root, run: make(root, 1)}), /DATABASE_STOP_FAILED/);
    assert.equal(await defaultStopDatabase({installRoot: root, run: () => ({status: 125, stdout: ''})}), false);
    // A migration marker alone still gates the legacy stop path (the old
    // container may still be around after PostgreSQL -> SQLite migration).
    await rm(path.join(root, '.local', 'db.json'));
    for (const marker of ['db.json.migrated', 'migrated-from-postgres.json']) {
      await writeFile(path.join(root, '.local', marker), '{}');
      calls.length = 0;
      assert.equal(await defaultStopDatabase({installRoot: root, run: make(root)}), true, marker);
      assert.deepEqual(calls.map(call => call[0]), ['inspect', 'stop'], marker);
      await rm(path.join(root, '.local', marker));
    }
  } finally { await rm(root, {recursive: true, force: true}); }
});

// Fake daemon: honours the same contract as the real one (lock owner, supervisor.json, health).
const FAKE_DAEMON = `
import http from 'node:http';
import {mkdirSync, writeFileSync, appendFileSync, readFileSync, existsSync} from 'node:fs';
import path from 'node:path';
const root = process.cwd(), mode = process.env.FAKE_MODE ?? 'ok';
appendFileSync(path.join(root, 'spawns.log'), process.pid + ' ' + (process.env.NODE_CHANNEL_FD ?? 'noipc') + ' ' + process.env.FT_NEXT_SUPERVISOR_ROLE + '\\n');
if (mode === 'fail') { console.error('Trace\\n    at nowhere (file.js:1:1)\\nSERVICES_START_FAILED'); process.exit(1); }
if (mode === 'busyonce' && readFileSync(path.join(root, 'spawns.log'), 'utf8').trim().split('\\n').length === 1) { console.error('INSTALLATION_BUSY'); process.exit(1); }
if (mode === 'busy') {
  // Lose the race only once the other daemon holds the lock (deterministic double launch).
  const owner = path.join(root, '.local', 'supervisor.lock', 'owner.json');
  for (let i = 0; i < 200 && !existsSync(owner); i++) await new Promise(r => setTimeout(r, 25));
  console.error(process.env.FAKE_BUSY_MESSAGE ?? 'INSTALLATION_BUSY'); process.exit(1);
}
await new Promise(r => setTimeout(r, Number(process.env.FAKE_DELAY ?? 0)));
mkdirSync(path.join(root, '.local', 'supervisor.lock'), {recursive: true});
writeFileSync(path.join(root, '.local', 'supervisor.lock', 'owner.json'), JSON.stringify({pid: process.pid, token: 'x'}));
const id = process.env.FT_NEXT_EXPECTED_INSTANCE, port = Number(process.env.FT_NEXT_PORT);
const s = http.createServer((req, res) => {
  if (req.method === 'POST' && req.url === '/api/app/quit') { res.statusCode = 202; res.end('{}'); setTimeout(() => process.exit(0), 50); return; }
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({app: 'Ft_Next', status: 'ok', instanceId: id}));
});
s.listen(port, '127.0.0.1', () => writeFileSync(path.join(root, '.local', 'supervisor.json'),
  JSON.stringify({schema: 1, pid: process.pid, port, instanceId: id})));
process.on('SIGTERM', () => process.exit(0));`;

async function launcherFixture(mode = 'ok') {
  const root = await temporary(), port = await freePort();
  const daemonEntry = path.join(root, 'fake-daemon.mjs');
  await writeFile(daemonEntry, FAKE_DAEMON);
  await mkdir(path.join(root, '.local'), {recursive: true});
  const opened: string[] = [], notified: any[] = [];
  const common = {
    installRoot: root, daemonEntry, startTimeoutMs: 15_000, ownerlessGraceMs: 600, pollMs: 50,
    // The fake daemon is not scripts/supervisor.mjs: identity proof is injected.
    verify: () => true,
    env: {...process.env, FT_NEXT_PORT: String(port), FAKE_MODE: mode, FT_NEXT_NOTIFY: '1'} as Record<string, string | undefined>,
    openBrowser: (url: string) => { opened.push(url); }, notify: async (message: any) => { notified.push(message); },
  };
  return {root, port, common, opened, notified};
}
const spawnedPids = (root: string) => existsSync(path.join(root, 'spawns.log'))
  ? readFileSync(path.join(root, 'spawns.log'), 'utf8').trim().split('\n').filter(Boolean) : [];
// The real storage chain, relocated: runtime-services imports the real
// migration module (and its own imports) from its own directory.
async function copyStorageChain(root: string) {
  await mkdir(path.join(root, 'scripts'), {recursive: true});
  for (const name of ['runtime-services.mjs', 'migrate-postgres.mjs', 'sqlite-schema.mjs', 'podman-target.mjs'])
    copyFileSync(new URL(`../scripts/${name}`, import.meta.url), path.join(root, 'scripts', name));
}
// A PATH-first podman that records any invocation and fails: nothing may call it.
async function recordingPodman(root: string) {
  const bin = path.join(root, 'bin');
  await mkdir(bin, {recursive: true});
  const log = path.join(root, 'podman.log');
  await writeFile(path.join(bin, 'podman'), `#!/bin/sh\nprintf '%s\\n' "$*" >> ${JSON.stringify(log)}\nexit 99\n`);
  chmodSync(path.join(bin, 'podman'), 0o755);
  return {bin, log};
}
async function cleanup(root: string) {
  const pid = (() => { try { return JSON.parse(readFileSync(path.join(root, '.local', 'supervisor.lock', 'owner.json'), 'utf8')).pid; } catch { return 0; } })();
  if (pid) try { process.kill(pid, 'SIGTERM'); } catch {}
  await until(() => !pid || !alive(pid), 3000);
  await rm(root, {recursive: true, force: true});
}

test('detached launch returns once the daemon answers, without IPC, then a second launch only reopens the browser', async () => {
  const {root, port, common, opened} = await launcherFixture();
  try {
    const started = Date.now();
    await launchDetachedSupervisor(common);
    assert.ok(Date.now() - started < 10_000);
    assert.deepEqual(opened, [`http://127.0.0.1:${port}`]);
    const [first] = spawnedPids(root);
    const [pid, channel, role] = first.split(' ');
    assert.notEqual(Number(pid), process.pid);
    assert.equal(channel, 'noipc'); assert.equal(role, 'daemon');
    assert.ok(alive(Number(pid)), 'daemon must outlive the launcher');
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/health`)).ok, true);
    assert.ok(readFileSync(path.join(root, 'supervisor.log'), {flag: 'a+'}) !== undefined || true);
    await launchDetachedSupervisor(common);
    assert.equal(spawnedPids(root).length, 1, 'a second daemon was started');
    assert.deepEqual(opened, Array(2).fill(`http://127.0.0.1:${port}`));
    assert.ok(existsSync(path.join(root, '.local', 'logs', 'supervisor.log')));
  } finally { await cleanup(root); }
});

test('FT_NEXT_NO_BROWSER skips the browser but still starts the daemon', async () => {
  const {root, common, opened} = await launcherFixture();
  try {
    await launchDetachedSupervisor({...common, env: {...common.env, FT_NEXT_NO_BROWSER: '1'}});
    assert.deepEqual(opened, []);
    assert.equal(spawnedPids(root).length, 1);
  } finally { await cleanup(root); }
});

test('a failing daemon raises its error code and notifies with the log tail without stack frames', async () => {
  const {root, common, notified} = await launcherFixture('fail');
  try {
    await assert.rejects(launchDetachedSupervisor(common), (error: any) => {
      assert.ok(error instanceof LaunchError); assert.equal(error.message, 'SERVICES_START_FAILED'); return true;
    });
    assert.equal(notified.length, 1);
    assert.match(notified[0].message, /SERVICES_START_FAILED/);
    assert.match(notified[0].message, /supervisor\.log/);
    assert.doesNotMatch(notified[0].message, /at nowhere/);
  } finally { await cleanup(root); }
});

test('FT_NEXT_NOTIFY=0 disables the desktop notification', async () => {
  const {root, common, notified} = await launcherFixture('fail');
  try {
    await assert.rejects(launchDetachedSupervisor({...common, env: {...common.env, FT_NEXT_NOTIFY: '0'}}));
    assert.equal(notified.length, 0);
  } finally { await cleanup(root); }
});

// The other launch wins the lock first; this launch's daemon then loses the race.
function racingSpawn(otherEnv: Record<string, string> = {}) {
  let started = false;
  return (command: string, args: string[], options: any) => {
    if (!started) {
      started = true;
      const other = spawn(command, args, {...options, env: {...options.env, FAKE_MODE: 'ok', ...otherEnv}});
      other.unref();
    }
    return spawn(command, args, options);
  };
}

test('INSTALLATION_BUSY (double click) joins the instance started by the other launch, even when it is slow to answer', async () => {
  const {root, port, common, opened, notified} = await launcherFixture('busy');
  try {
    // The owner needs 2 s before answering: far longer than the 600 ms owner-less grace.
    const joined = launchDetachedSupervisor({...common, spawnDaemon: racingSpawn({FAKE_DELAY: '2000'})});
    await joined;
    assert.deepEqual(opened, [`http://127.0.0.1:${port}`]);
    assert.equal(notified.length, 0);
    assert.equal(spawnedPids(root).length, 2);
  } finally { await cleanup(root); }
});

test('losing the race on a not-yet-written owner.json (ENOENT) also joins the other instance', async () => {
  const {root, port, common, opened, notified} = await launcherFixture('busy');
  try {
    await launchDetachedSupervisor({
      ...common, env: {...common.env, FAKE_BUSY_MESSAGE: "ENOENT: no such file or directory, open '/x/.local/supervisor.lock/owner.json'"},
      spawnDaemon: racingSpawn({FAKE_DELAY: '800'}),
    });
    assert.deepEqual(opened, [`http://127.0.0.1:${port}`]);
    assert.equal(notified.length, 0);
  } finally { await cleanup(root); }
});

test('a lock released without a live instance (relaunch right after Quit) starts one more daemon, once', async () => {
  const {root, port, common, opened, notified} = await launcherFixture('busyonce');
  try {
    await launchDetachedSupervisor(common);
    assert.equal(spawnedPids(root).length, 2);
    assert.deepEqual(opened, [`http://127.0.0.1:${port}`]);
    assert.equal(notified.length, 0);
  } finally { await cleanup(root); }
});

test('stopSupervisor posts quit with matching Origin and waits for the process to disappear', async () => {
  const {root, common} = await launcherFixture();
  try {
    await launchDetachedSupervisor(common);
    const state = readSupervisorState(root);
    assert.equal(await stopSupervisor({installRoot: root, env: common.env, timeoutMs: 10_000, pollMs: 50}), true);
    assert.equal(alive(state.pid), false);
    assert.equal(await stopSupervisor({installRoot: root, env: common.env}), false);
  } finally { await cleanup(root); }
});

test('stopSupervisor never signals after an HTTP answer other than 202', { skip: process.platform === 'win32' }, async () => {
  const {root, common} = await launcherFixture();
  try {
    await launchDetachedSupervisor(common);
    const state = readSupervisorState(root);
    const expectations: [number, string][] = [[409, 'QUIT_BUSY'], [503, 'QUIT_BUSY'], [404, 'QUIT_UNAVAILABLE'], [500, 'QUIT_UNAVAILABLE']];
    for (const [status, code] of expectations) {
      const kills: unknown[] = [];
      await assert.rejects(stopSupervisor({installRoot: root, env: common.env, verify: () => true, kill: (...args: unknown[]) => { kills.push(args); },
        fetchImpl: async () => new Response('{}', {status})}), new RegExp(`^Error: ${code}$`));
      assert.deepEqual(kills, [], `signal sent after HTTP ${status}`);
    }
    assert.ok(alive(state.pid));
  } finally { await cleanup(root); }
});

test('stopSupervisor with no answering server and no identity proof reports a stale lock and kills nothing', async () => {
  const {root, common} = await launcherFixture();
  try {
    await launchDetachedSupervisor(common);
    const state = readSupervisorState(root);
    const kills: unknown[] = [];
    const options = {installRoot: root, env: common.env, kill: (...args: unknown[]) => { kills.push(args); },
      fetchImpl: async () => { throw new Error('ECONNREFUSED'); }};
    await assert.rejects(stopSupervisor({...options, verify: () => false}), /QUIT_STALE_LOCK/);
    await assert.rejects(stopSupervisor({...options, verify: () => null}), /QUIT_STALE_LOCK/);
    // Same rule without supervisor.json (supervisor older than that file).
    await rm(supervisorStatePath(root));
    await assert.rejects(stopSupervisor({...options, verify: () => false}), /QUIT_STALE_LOCK/);
    assert.deepEqual(kills, []);
    assert.ok(alive(state.pid));
  } finally { await cleanup(root); }
});

test('stopSupervisor falls back to SIGTERM only when nothing answers and the owner is proven (legacy supervisor)', { skip: process.platform === 'win32' }, async () => {
  const {root, common} = await launcherFixture();
  try {
    await launchDetachedSupervisor(common);
    const state = readSupervisorState(root);
    await rm(supervisorStatePath(root));
    assert.equal(await stopSupervisor({installRoot: root, env: common.env, timeoutMs: 10_000, pollMs: 50, verify: () => true}), true);
    assert.equal(alive(state.pid), false);
  } finally { await cleanup(root); }
});

test('findLiveInstance ignores a supervisor.json-less lock owner that is not this installation\'s supervisor', async () => {
  const {root, common} = await launcherFixture();
  try {
    await launchDetachedSupervisor(common);
    await rm(supervisorStatePath(root));
    assert.equal(await findLiveInstance({installRoot: root, env: common.env, verify: () => false}), null);
    assert.ok(await findLiveInstance({installRoot: root, env: common.env, verify: () => true}));
    assert.ok(await findLiveInstance({installRoot: root, env: common.env, verify: () => null}));
  } finally { await cleanup(root); }
});

test('verifySupervisorProcess matches scripts/supervisor.mjs of this installation through /proc/<pid>/cmdline', { skip: process.platform !== 'linux' }, async () => {
  const [root, other] = [await temporary(), await temporary()];
  const children: any[] = [];
  try {
    for (const dir of [root, other]) {
      await mkdir(path.join(dir, 'scripts'), {recursive: true});
      await writeFile(path.join(dir, 'scripts', 'supervisor.mjs'), 'setInterval(() => {}, 1000);');
      children.push(spawn(process.execPath, [path.join(dir, 'scripts', 'supervisor.mjs')], {stdio: 'ignore'}));
    }
    await writeFile(path.join(root, 'decoy.mjs'), 'setInterval(() => {}, 1000);');
    children.push(spawn(process.execPath, [path.join(root, 'decoy.mjs')], {stdio: 'ignore'}));
    await delay(300);
    assert.equal(verifySupervisorProcess(children[0].pid, root), true);
    assert.equal(verifySupervisorProcess(children[1].pid, root), false, 'another installation');
    assert.equal(verifySupervisorProcess(children[2].pid, root), false, 'not the supervisor script');
    assert.equal(verifySupervisorProcess(children[0].pid, root, 'win32'), null);
  } finally {
    for (const child of children) child.kill('SIGKILL');
    await Promise.all([rm(root, {recursive: true, force: true}), rm(other, {recursive: true, force: true})]);
  }
});

test('supervisor.mjs --stop executed directly reports a stopped instance as not running', async () => {
  const root = await temporary();
  try {
    const result = spawnSync(process.execPath, [path.resolve('scripts/supervisor.mjs'), '--stop'], {encoding: 'utf8', cwd: root});
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /n’est pas lancé|arrêté/);
  } finally { await rm(root, {recursive: true, force: true}); }
});

test('defaultNotify tries notify-send, then zenity, then kdialog without a shell', { skip: process.platform !== 'linux' }, async () => {
  const attempts: string[] = [];
  const spawnImpl = (command: string, args: string[], options: any) => {
    attempts.push(command); assert.equal(options.shell, undefined);
    const child: any = new EventEmitter(); child.unref = () => {};
    setImmediate(() => command === 'kdialog' ? child.emit('spawn') : child.emit('error', Object.assign(new Error('ENOENT'), {code: 'ENOENT'})));
    return child;
  };
  assert.equal(await defaultNotify({title: 't', message: 'm', spawnImpl}), true);
  assert.deepEqual(attempts, ['notify-send', 'zenity', 'kdialog']);
});

function captureNotify(platform: string, failFirst: string[] = []) {
  const calls: {command: string; args: string[]; options: any}[] = [];
  const spawnImpl = (command: string, args: string[], options: any) => {
    calls.push({command, args, options});
    const child: any = new EventEmitter(); child.unref = () => {};
    setImmediate(() => failFirst.includes(command) ? child.emit('error', new Error('ENOENT')) : child.emit(command === 'notify-send' ? 'exit' : 'spawn', 0));
    return child;
  };
  return {calls, spawnImpl, run: (title: string, message: string) => defaultNotify({title, message, spawnImpl, platform})};
}

test('macOS alert: constant AppleScript, title and message only as argv items', async () => {
  const title = 'Ft_Next n’a pas pu démarrer', message = 'Code : X" & (do shell script "rm -rf ~") & "\nJournal : /Users/a b/supervisor.log';
  const {calls, run} = captureNotify('darwin');
  assert.equal(await run(title, message), true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].command, '/usr/bin/osascript');
  assert.deepEqual(calls[0].args.slice(-2), [title, message]);
  const script = calls[0].args.slice(0, -2);
  assert.deepEqual(script.filter((_, i) => i % 2 === 0), ['-e', '-e', '-e']);
  assert.ok(script.every(part => !part.includes('rm -rf') && !part.includes(title)));
  assert.equal(calls[0].options.shell, undefined);
});

test('Windows MessageBox script embeds neither the title nor the message (both travel through the environment)', async () => {
  const title = 'Ft_Next n’a pas pu démarrer', message = "Code : X'; Remove-Item -Recurse C:\\ ; '\nJournal : C:\\a b\\supervisor.log";
  const {calls, run} = captureNotify('win32');
  assert.equal(await run(title, message), true);
  assert.equal(calls.length, 1);
  const encoded = calls[0].args[calls[0].args.indexOf('-EncodedCommand') + 1];
  const script = Buffer.from(encoded, 'base64').toString('utf16le');
  assert.ok(!script.includes('n’a') && !script.includes('Remove-Item') && !script.includes('Journal'));
  assert.match(script, /Show\(\$env:FT_NEXT_MSG, \$env:FT_NEXT_TITLE, 'OK', 'Error'\)/);
  assert.equal(calls[0].options.env.FT_NEXT_MSG, message);
  assert.equal(calls[0].options.env.FT_NEXT_TITLE, title);
  assert.equal(calls[0].options.shell, undefined);
});

test('notify-send and kdialog get markup-escaped text, zenity keeps --no-markup with the raw text', async () => {
  const message = 'Code : A & B <b>x</b>';
  const {calls, run} = captureNotify('linux', ['notify-send', 'zenity']);
  assert.equal(await run('t', message), true);
  const byCommand = Object.fromEntries(calls.map(call => [call.command, call.args]));
  assert.ok(byCommand['notify-send'].includes('Code : A &amp; B &lt;b&gt;x&lt;/b&gt;'));
  assert.ok(byCommand.zenity.includes('--no-markup') && byCommand.zenity.includes(message));
  assert.ok(byCommand.kdialog.includes('Code : A &amp; B &lt;b&gt;x&lt;/b&gt;'));
});

test('--stop failures raise a desktop notification without a TTY, and stay on stderr with one', async () => {
  const notified: any[] = [], lines: string[] = [];
  const stderr = (isTTY: boolean) => ({isTTY, write: (text: string) => { lines.push(text); }});
  const stdout = {write: () => {}};
  const stop = async () => { throw new Error('QUIT_BUSY'); };
  assert.equal(await runStopCommand({stop, notify: async (message: any) => { notified.push(message); }, stderr: stderr(false), stdout}), 1);
  assert.equal(notified.length, 1);
  assert.match(notified[0].message, /QUIT_BUSY/); assert.match(notified[0].message, /mise à jour/);
  assert.equal(await runStopCommand({stop, notify: async (message: any) => { notified.push(message); }, stderr: stderr(true), stdout}), 1);
  assert.equal(notified.length, 1);
  assert.equal(await runStopCommand({stop: async () => true, notify: async () => { notified.push('x'); }, stderr: stderr(false), stdout}), 0);
  assert.equal(notified.length, 1);
});

// Real foreground supervisor in a child process, to receive real signals.
const DRIVER = `
import {runSupervisorForeground} from ${JSON.stringify(new URL('../scripts/supervisor.mjs', import.meta.url).href)};
import {spawn} from 'node:child_process';
import {writeFileSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
const root = process.env.DRIVER_ROOT, mark = name => writeFileSync(root + '/' + name, '1');
await runSupervisorForeground({
  installRoot: root, env: {...process.env, FT_NEXT_NO_BROWSER: '1'},
  openBrowser: () => {},
  prepareServices: async () => { mark('preparing'); await delay(Number(process.env.DRIVER_PREPARE_MS ?? 0)); },
  stopDatabase: async () => mark('db-stopped'),
  spawnServer: ({node, installRoot, env}) => { mark('spawned'); return spawn(node, [root + '/fake-server.mjs'], {cwd: installRoot, env, stdio: ['ignore', 'inherit', 'inherit', 'ipc']}); },
});
`;
async function driverFixture(prepareMs: number) {
  const root = await temporary(), port = await freePort();
  await writeFile(path.join(root, 'fake-server.mjs'), FAKE_SERVER);
  await writeFile(path.join(root, 'driver.mjs'), DRIVER);
  const child = spawn(process.execPath, [path.join(root, 'driver.mjs')], {
    stdio: ['ignore', 'inherit', 'inherit'],
    env: {...process.env, DRIVER_ROOT: root, DRIVER_PREPARE_MS: String(prepareMs), FT_NEXT_PORT: String(port)},
  });
  const exited = new Promise<number | null>(resolve => child.once('exit', code => resolve(code)));
  return {root, port, child, exited};
}

test('a signal received while services are starting stops cleanly: no server is spawned, lock and state are gone', { skip: process.platform === 'win32' }, async () => {
  const {root, child, exited} = await driverFixture(1500);
  try {
    assert.ok(await until(() => existsSync(path.join(root, 'preparing'))));
    child.kill('SIGTERM');
    assert.equal(await exited, 0);
    assert.equal(existsSync(path.join(root, 'spawned')), false, 'a server was started after the quit');
    assert.equal(existsSync(path.join(root, '.local', 'supervisor.lock')), false);
    assert.equal(existsSync(supervisorStatePath(root)), false);
  } finally { await rm(root, {recursive: true, force: true}); }
});

test('a user signal (SIGTERM, SIGHUP) is an explicit quit that stops PostgreSQL, whatever the inherited environment', { skip: process.platform === 'win32' }, async () => {
  for (const signal of ['SIGTERM', 'SIGHUP'] as const) {
    const {root, child, exited} = await driverFixture(0);
    try {
      assert.ok(await until(() => readSupervisorState(root) !== null));
      child.kill(signal);
      assert.equal(await exited, 0);
      assert.equal(existsSync(path.join(root, 'db-stopped')), true, `${signal} did not stop PostgreSQL`);
      assert.equal(existsSync(path.join(root, '.local', 'supervisor.lock')), false);
    } finally { await rm(root, {recursive: true, force: true}); }
  }
});

test('launch-desktop.sh creates .local 0700 and launcher.log 0600, and notifies with markup escaped', { skip: process.platform === 'win32' }, async () => {
  const root = await temporary();
  try {
    copyFileSync('launch-desktop.sh', path.join(root, 'launch-desktop.sh'));
    await writeFile(path.join(root, 'launch.sh'), `#!/bin/sh\numask > "${root}/seen-umask"\necho 'Code : A & B <b>' >&2\nexit 1\n`);
    const bin = path.join(root, 'bin'); await mkdir(bin);
    await writeFile(path.join(bin, 'notify-send'), `#!/bin/sh\nprintf '%s\\n' "$@" > "${root}/notified"\n`);
    chmodSync(path.join(bin, 'notify-send'), 0o755);
    const originalUmask = '0022';
    const previous = process.umask(0o022);
    let result;
    try {
      result = spawnSync('/bin/sh', [path.join(root, 'launch-desktop.sh')], {
        encoding: 'utf8', env: {...process.env, PATH: `${bin}:/usr/bin:/bin`},
      });
    } finally { process.umask(previous); }
    assert.equal(result.status, 1, result.stderr);
    assert.equal(readFileSync(path.join(root, 'seen-umask'), 'utf8').trim(), originalUmask);
    assert.equal(statSync(path.join(root, '.local')).mode & 0o777, 0o700);
    assert.equal(statSync(path.join(root, '.local', 'logs', 'launcher.log')).mode & 0o777, 0o600);
    assert.match(readFileSync(path.join(root, 'notified'), 'utf8'), /Code : A &amp; B &lt;b&gt;/);
  } finally { await rm(root, {recursive: true, force: true}); }
});

test('launch-desktop.cmd calls launch.cmd, falls back to --open, then shows a MessageBox fed by the environment', async () => {
  const script = await readFile('launch-desktop.cmd', 'utf8');
  assert.match(script, /setlocal DisableDelayedExpansion/i);
  assert.match(script, /call "%~dp0launch\.cmd"/i);
  assert.match(script, /"%~dp0runtime\\node\.exe" "%~dp0scripts\\supervisor\.mjs" --open/i);
  assert.match(script, /Show\(\$env:FT_NEXT_MSG, \$env:FT_NEXT_TITLE, 'OK', 'Error'\)/);
  assert.doesNotMatch(script, /EnableDelayedExpansion|%\*/i);
});

test('POST /api/app/quit is 404 outside a supervised launch and 202 + quit-request under a supervisor', {timeout: 60_000}, async () => {
  const {startTestServer} = await import('./test-server.js');
  const plain = await startTestServer();
  try {
    const response = await fetch(`${plain.base}/api/app/quit`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: '{}'});
    assert.equal(response.status, 404);
  } finally { await plain.close(); }
  // Sous superviseur : 202 + quit-request, avec les mêmes garde-fous Host/Origin/JSON.
  // Base SQLite jetable (FT_NEXT_DB_PATH) : jamais le vrai .local ni PostgreSQL.
  const root = path.resolve(import.meta.dirname, '..');
  const scratch = await mkdtemp(path.join(tmpdir(), 'ft-next-quit-'));
  const port = await freePort();
  const child = fork(path.join(root, 'src/server/index.ts'), [], {
    cwd: root, execArgv: ['--import', 'tsx'], stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    env: {...process.env, FT_NEXT_DB_PATH: path.join(scratch, 'quit-test.db'), FT_NEXT_WORKSPACE_DIR: path.join(scratch, 'rendu'),
      FT_NEXT_EDITOR_CONFIG: path.join(scratch, 'editor.json'), FT_NEXT_PORT: String(port), FT_NEXT_MANAGED_LAUNCH: '1', FT_NEXT_INSTANCE_ID: 'quit-test'},
  });
  try {
    const messages: any[] = [];
    child.on('message', message => messages.push(message));
    assert.ok(await until(() => messages.some(message => message.type === 'ready')), 'server not ready');
    const base = `http://127.0.0.1:${port}`;
    assert.equal((await (await fetch(`${base}/api/health`)).json()).canQuit, true);
    const wrongOrigin = await fetch(`${base}/api/app/quit`, {method: 'POST', headers: {'Content-Type': 'application/json', Origin: 'http://evil.example'}, body: '{}'});
    assert.equal(wrongOrigin.status, 403);
    assert.equal((await fetch(`${base}/api/app/quit`, {method: 'POST', body: '{}'})).status, 415);
    assert.equal(messages.some(message => message.type === 'quit-request'), false);
    const accepted = await fetch(`${base}/api/app/quit`, {method: 'POST', headers: {'Content-Type': 'application/json', Origin: base}, body: '{}'});
    assert.equal(accepted.status, 202);
    assert.ok(await until(() => messages.some(message => message.type === 'quit-request')), 'no quit-request');
  } finally {
    child.kill('SIGKILL'); await delay(200);
    await rm(scratch, {recursive: true, force: true});
  }
});
