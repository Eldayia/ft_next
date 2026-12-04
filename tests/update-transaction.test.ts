import test, {type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import fsPromises from 'node:fs/promises';
import {type PathLike} from 'node:fs';
import {mkdtemp, mkdir, writeFile, readFile, rm, copyFile, rename, readdir, lstat, chmod, open, realpath} from 'node:fs/promises';
import timersPromises from 'node:timers/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import childProcess, {spawn} from 'node:child_process';
import {syncBuiltinESMExports} from 'node:module';
import {EventEmitter} from 'node:events';
import {createServer} from 'node:net';
import {pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {createUpdateBundle} from '../scripts/update-bundle.mjs';
import {rewriteUpdateBundle, writeProductionFixture} from './update-fixture';
import {SERVICE_FILES, serviceFingerprint, createUpdateJob, updateUpdateJob, abandonUpdateJob,
  stageUpdateJob, readUpdateJob, updatePaths, prepareUpdateHandoff, cancelUpdateHandoff,
  applyStagedUpdate, recoverPendingUpdate, atomicJSON, acquireHelperLock, readActiveUpdateJob, startUpdatedSupervisor,
  renameWithRetry} from '../scripts/update-core.mjs';

const platform = process.platform === 'win32' ? 'win32-x64' : process.platform === 'darwin' ? 'darwin-arm64' : 'linux-x64';
// The scratch parent must be the resolved real directory: macOS exposes its
// per-user tmpdir under the /var -> /private/var link, while the updater's
// staging, lock and supervisor identity checks refuse or canonicalize links.
const temp = async () => {
  const parent = tmpdir();
  await mkdir(parent, {recursive: true});
  return mkdtemp(path.join(await realpath(parent), 'ft-next-transaction-'));
};
async function file(root: string, name: string, content: string) {
  await mkdir(path.dirname(path.join(root, name)), {recursive: true});
  await writeFile(path.join(root, name), content);
}
async function app(root: string, version: string) {
  await writeProductionFixture(root, {version, platform});
  for (const name of SERVICE_FILES) await file(root, name, `// ${name}\n`);
  for (const name of ['src/server/index.ts', 'scripts/supervisor.mjs', 'scripts/update-core.mjs',
    'scripts/update-helper.mjs', 'scripts/update-bundle.mjs', 'scripts/podman-target.mjs',
    'node_modules/tsx/dist/loader.mjs', 'runtime/LICENSE', 'NODE-LICENSE'])
    await file(root, name, `${version}\n`);
  await file(root, platform === 'win32-x64' ? 'runtime/node.exe' : 'runtime/bin/node', version);
  await file(root, 'package.json', JSON.stringify({name: 'ft_next', version, type: 'module'}));
  await file(root, 'release.json', JSON.stringify({name: 'Ft_Next', version, platform, node: 'v26.14.0', updaterProtocol: 1,
    stateCompatibility: 1, serviceFingerprint: await serviceFingerprint(root)}));
}
async function fixture() {
  const directory = await temp(), root = path.join(directory, 'installed'), next = path.join(directory, 'next');
  await app(root, '0.1.0'); await app(next, '0.2.0');
  await file(root, '.local/installation.json', JSON.stringify({schema: 1, mode: 'installed', platform, updaterProtocol: 1}));
  await file(root, '.local/db.json', '{"password":"secret"}');
  await file(root, '.local/browser-profile/persistent', 'cookies');
  await file(root, 'custom-settings.json', 'user settings');
  await file(root, 'bootstrap.mjs', 'stable bootstrap');
  await file(root, 'launch.cmd', 'stable launcher');
  const job = await createUpdateJob({installRoot: root, version: '0.2.0', platform});
  await createUpdateBundle({sourceRoot: next, destination: job.archivePath, version: '0.2.0', platform});
  return {directory, root, next, ...job};
}
async function preserved(root: string) {
  assert.equal(await readFile(path.join(root, '.local/db.json'), 'utf8'), '{"password":"secret"}');
  assert.equal(await readFile(path.join(root, '.local/browser-profile/persistent'), 'utf8'), 'cookies');
  assert.equal(await readFile(path.join(root, 'custom-settings.json'), 'utf8'), 'user settings');
  assert.equal(await readFile(path.join(root, 'bootstrap.mjs'), 'utf8'), 'stable bootstrap');
  assert.equal(await readFile(path.join(root, 'launch.cmd'), 'utf8'), 'stable launcher');
}
test('Windows updated supervisor spawn is detached and hidden while retaining private IPC/logs', async t => {
  const directory = await temp();
  await mkdir(path.join(directory, '.local'));
  const platformDescriptor = Object.getOwnPropertyDescriptor(process, 'platform');
  assert.ok(platformDescriptor);
  let launch: {command: string; args: string[]; options: any} | undefined;
  let unref = false;
  const messages: unknown[] = [];
  const fake = Object.assign(new EventEmitter(), {
    pid: 12345, exitCode: null, signalCode: null, connected: true,
    send(message: unknown) { messages.push(message); },
    disconnect() { fake.connected = false; }, unref() { unref = true; },
  });
  try {
    t.mock.method(childProcess, 'spawn', ((command: string, args: string[], options: any) => {
      launch = {command, args, options}; return fake;
    }) as unknown as typeof spawn);
    syncBuiltinESMExports(); // update the production module's live builtin ESM binding
    t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({
      app: 'Ft_Next', status: 'ok', appVersion: '0.2.0', instanceId: launch!.options.env.FT_NEXT_EXPECTED_INSTANCE,
    })));
    Object.defineProperty(process, 'platform', {...platformDescriptor, value: 'win32'});
    const checked = await startUpdatedSupervisor({installRoot: directory, version: '0.2.0', jobId: 'b'.repeat(32)});
    assert.ok(launch);
    assert.equal(launch.command, path.join(directory, 'runtime', 'node.exe'));
    assert.deepEqual(launch.args, [path.join(directory, 'scripts', 'supervisor.mjs')]);
    assert.equal(launch.options.detached, true, 'unref/disconnect cannot replace Windows process detachment');
    assert.equal(launch.options.windowsHide, true);
    assert.equal(launch.options.stdio[0], 'ignore');
    assert.equal(typeof launch.options.stdio[1], 'number');
    assert.equal(launch.options.stdio[1], launch.options.stdio[2]);
    assert.equal(launch.options.stdio[3], 'ipc');
    checked.release!();
    assert.deepEqual(messages, [{type: 'update-commit', jobId: 'b'.repeat(32)}]);
    assert.equal(fake.connected, false);
    assert.equal(unref, true);
  } finally {
    Object.defineProperty(process, 'platform', platformDescriptor);
    t.mock.restoreAll(); syncBuiltinESMExports();
    await rm(directory, {recursive: true, force: true});
  }
});
test('fingerprint is deterministic, CRLF-independent and sensitive to content', async () => {
  const directory = await temp();
  try {
    for (const name of SERVICE_FILES) await file(directory, name, 'first\nsecond\n');
    const initial = await serviceFingerprint(directory);
    for (const name of SERVICE_FILES) await file(directory, name, 'first\r\nsecond\r\n');
    assert.equal(await serviceFingerprint(directory), initial);
    await file(directory, SERVICE_FILES[0], 'different\n');
    assert.notEqual(await serviceFingerprint(directory), initial);
    await rm(path.join(directory, SERVICE_FILES[1]));
    await assert.rejects(serviceFingerprint(directory));
  } finally { await rm(directory, {recursive: true, force: true}); }
});
test('checkout, downgrade, unknown platform and concurrent job are refused', async () => {
  const f = await fixture();
  try {
    await assert.rejects(createUpdateJob({installRoot: f.root, version: '0.3.0', platform}), /UPDATE_BUSY/);
    await assert.rejects(createUpdateJob({installRoot: f.root, version: '0.1.0', platform}), /NOT_NEWER/);
    await mkdir(path.join(f.root, '.git'));
    await assert.rejects(createUpdateJob({installRoot: f.root, version: '0.3.0', platform}), /UNSUPPORTED_INSTALLATION/);
  } finally { await rm(f.directory, {recursive: true, force: true}); }
});
test('progress is bounded and failure releases the active job without touching data', async () => {
  const f = await fixture();
  try {
    await updateUpdateJob(f.root, f.jobId, {downloadedBytes: 123, phase: 'verifying'});
    assert.equal((await readUpdateJob(f.root, f.jobId)).downloadedBytes, 123);
    await assert.rejects(updateUpdateJob(f.root, f.jobId, {downloadedBytes: -1}));
    await assert.rejects(updateUpdateJob(f.root, f.jobId, {phase: 'committed' as any}));
    await abandonUpdateJob(f.root, f.jobId, 'DOWNLOAD_FAILED');
    assert.equal((await readUpdateJob(f.root, f.jobId)).errorCode, 'DOWNLOAD_FAILED');
    await assert.rejects(lstat(updatePaths(f.root, f.jobId).active), {code: 'ENOENT'});
    await preserved(f.root);
    await createUpdateJob({installRoot: f.root, version: '0.3.0', platform});
  } finally { await rm(f.directory, {recursive: true, force: true}); }
});
test('an abandoned preparation without marker is reconciled at next bootstrap', async () => {
  const f = await fixture();
  try {
    assert.equal((await recoverPendingUpdate(f.root))?.errorCode, 'UPDATE_INTERRUPTED');
    assert.equal((await readUpdateJob(f.root, f.jobId)).phase, 'failed');
    assert.equal(await recoverPendingUpdate(f.root), null);
    await createUpdateJob({installRoot: f.root, version: '0.2.0', platform});
    await preserved(f.root);
  } finally { await rm(f.directory, {recursive: true, force: true}); }
});
test('active job status is public and staged state survives restart without application', async () => {
  const f = await fixture();
  try {
    await stageUpdateJob({installRoot: f.root, jobId: f.jobId});
    assert.deepEqual(await readActiveUpdateJob(f.root), {id: f.jobId, targetVersion: '0.2.0', phase: 'staged'});
    assert.equal((await recoverPendingUpdate(f.root))?.phase, 'staged');
    assert.equal(JSON.parse(await readFile(path.join(f.root, 'package.json'), 'utf8')).version, '0.1.0');
    await assert.rejects(lstat(updatePaths(f.root, f.jobId).recovery), {code: 'ENOENT'});
    await abandonUpdateJob(f.root, f.jobId);
    assert.equal(await readActiveUpdateJob(f.root), null);
    await atomicJSON(updatePaths(f.root, f.jobId).active, {schema: 1, jobId: '../../escape'});
    await assert.rejects(readActiveUpdateJob(f.root), /INVALID_JOB_ID/);
  } finally { await rm(f.directory, {recursive: true, force: true}); }
});
test('staging refuses changed services or incompatible state and releases its lock', async t => {
  for (const change of ['services', 'state']) await t.test(change, async () => {
    const f = await fixture();
    try {
      if (change === 'services') {
        await rm(f.archivePath);
        await file(f.next, SERVICE_FILES[0], 'changed service');
        const metadata = JSON.parse(await readFile(path.join(f.next, 'release.json'), 'utf8'));
        await file(f.next, 'release.json', JSON.stringify({...metadata, serviceFingerprint: await serviceFingerprint(f.next)}));
        await createUpdateBundle({sourceRoot: f.next, destination: f.archivePath, version: '0.2.0', platform});
      } else {
        await rewriteUpdateBundle(f.archivePath, files => {
          const metadata = JSON.parse(files.get('release.json')!.toString('utf8'));
          files.set('release.json', Buffer.from(JSON.stringify({...metadata, stateCompatibility: 2})));
        });
      }
      await assert.rejects(stageUpdateJob({installRoot: f.root, jobId: f.jobId}), /INCOMPATIBLE|APPLICATION_IDENTITY/);
      assert.equal((await readUpdateJob(f.root, f.jobId)).phase, 'failed');
      await assert.rejects(lstat(updatePaths(f.root, f.jobId).active), {code: 'ENOENT'});
      await preserved(f.root);
    } finally { await rm(f.directory, {recursive: true, force: true}); }
  });
});
test('incomplete handcrafted application is rejected before backup, rename or healthcheck', async t => {
  for (const prefix of ['content/', 'dist/', 'commented-index', 'unclosed-comment']) await t.test(prefix, async () => {
    const f = await fixture();
    try {
      await rewriteUpdateBundle(f.archivePath, files => {
        if (prefix === 'commented-index' || prefix === 'unclosed-comment')
          files.set('dist/index.html', Buffer.from(`<!doctype html><!-- <script src="/assets/app.js"></script>${prefix === 'commented-index' ? ' -->' : ''}`));
        else for (const name of files.keys()) if (name.startsWith(prefix)) files.delete(name);
      });
      await assert.rejects(stageUpdateJob({installRoot: f.root, jobId: f.jobId}), /INCOMPLETE_UPDATE|MISSING_UI_ENTRY/);
      let checks = 0;
      await assert.rejects(applyStagedUpdate({installRoot: f.root, jobId: f.jobId,
        startAndCheck: async () => { checks++; return {healthy: true}; }}), /NOT_DRAINED|NOT_ACTIVE/);
      assert.equal(checks, 0);
      await assert.rejects(lstat(updatePaths(f.root, f.jobId).backupRoot), {code: 'ENOENT'});
      assert.equal(await readFile(path.join(f.root, 'content/exercises.ts'), 'utf8'),
        await readFile(path.join(f.next, 'content/exercises.ts'), 'utf8'));
      assert.equal(JSON.parse(await readFile(path.join(f.root, 'package.json'), 'utf8')).version, '0.1.0');
      await preserved(f.root);
    } finally { await rm(f.directory, {recursive: true, force: true}); }
  });
});
test('handoff and apply recheck UI/content completeness after staging', async t => {
  for (const step of ['handoff', 'apply']) await t.test(step, async () => {
    const f = await fixture();
    try {
      await stageUpdateJob({installRoot: f.root, jobId: f.jobId});
      if (step === 'apply') await prepareUpdateHandoff(f.root, f.jobId);
      await rm(path.join(f.stageRoot, step === 'handoff' ? 'content' : 'dist/assets/app.js'), {recursive: true});
      let checks = 0;
      if (step === 'handoff') await assert.rejects(prepareUpdateHandoff(f.root, f.jobId), /INCOMPLETE_UPDATE/);
      else await assert.rejects(applyStagedUpdate({installRoot: f.root, jobId: f.jobId,
        startAndCheck: async () => { checks++; return {healthy: true}; }}), /INCOMPLETE_UPDATE/);
      assert.equal(checks, 0);
      await assert.rejects(lstat(updatePaths(f.root, f.jobId).backupRoot), {code: 'ENOENT'});
      assert.equal(JSON.parse(await readFile(path.join(f.root, 'package.json'), 'utf8')).version, '0.1.0');
      await preserved(f.root);
    } finally { await rm(f.directory, {recursive: true, force: true}); }
  });
});
test('commit replaces managed paths and licenses only, preserving root/secret/profile/settings', async () => {
  const f = await fixture();
  try {
    await stageUpdateJob({installRoot: f.root, jobId: f.jobId});
    const handoff = await prepareUpdateHandoff(f.root, f.jobId);
    assert.notEqual(handoff.node, process.execPath);
    assert.ok(handoff.node.includes(path.join('.local', 'updater-runtime')));
    const result = await applyStagedUpdate({installRoot: f.root, jobId: f.jobId, startAndCheck: async options => {
      assert.equal(options.version, '0.2.0');
      assert.equal(JSON.parse(await readFile(path.join(f.root, 'package.json'), 'utf8')).version, '0.2.0');
      return {healthy: true};
    }});
    assert.equal(result.phase, 'committed');
    assert.equal(await readFile(path.join(f.root, 'NODE-LICENSE'), 'utf8'), '0.2.0\n');
    await preserved(f.root);
    await assert.rejects(lstat(updatePaths(f.root, f.jobId).recovery), {code: 'ENOENT'});
    assert.equal(await recoverPendingUpdate(f.root), null);
  } finally { await rm(f.directory, {recursive: true, force: true}); }
});
test('failed health rolls back files, runtime and licenses, preserving data', async () => {
  const f = await fixture();
  try {
    await stageUpdateJob({installRoot: f.root, jobId: f.jobId});
    await prepareUpdateHandoff(f.root, f.jobId);
    await assert.rejects(applyStagedUpdate({installRoot: f.root, jobId: f.jobId, startAndCheck: async () => {
      throw new Error('health failed');
    }}), /health failed/);
    assert.equal((await readUpdateJob(f.root, f.jobId)).phase, 'rolled-back');
    assert.equal(JSON.parse(await readFile(path.join(f.root, 'package.json'), 'utf8')).version, '0.1.0');
    assert.equal(await readFile(path.join(f.root, 'NODE-LICENSE'), 'utf8'), '0.1.0\n');
    await preserved(f.root);
  } finally { await rm(f.directory, {recursive: true, force: true}); }
});
test('drain abort leaves application files untouched and clears recovery marker', async () => {
  const f = await fixture();
  try {
    await stageUpdateJob({installRoot: f.root, jobId: f.jobId});
    await prepareUpdateHandoff(f.root, f.jobId);
    await cancelUpdateHandoff(f.root, f.jobId);
    assert.equal((await readUpdateJob(f.root, f.jobId)).errorCode, 'UPDATE_DRAIN_TIMEOUT');
    assert.equal(JSON.parse(await readFile(path.join(f.root, 'package.json'), 'utf8')).version, '0.1.0');
    await assert.rejects(lstat(updatePaths(f.root, f.jobId).recovery), {code: 'ENOENT'});
    await preserved(f.root);
  } finally { await rm(f.directory, {recursive: true, force: true}); }
});
test('recovery handles a crash immediately after old/new rename, before journal flush', async t => {
  for (const newMoved of [false, true]) await t.test(`newMoved=${newMoved}`, async () => {
    const f = await fixture();
    try {
      await stageUpdateJob({installRoot: f.root, jobId: f.jobId});
      await prepareUpdateHandoff(f.root, f.jobId);
      const p = updatePaths(f.root, f.jobId);
      await mkdir(p.backupRoot);
      const journal = JSON.parse(await readFile(p.journal, 'utf8'));
      await atomicJSON(p.journal, {...journal, phase: 'switching', moves: [
        {relativePath: 'src', hadOld: true, hasNew: true, oldMoved: false, newMoved: false},
      ]});
      await rename(path.join(f.root, 'src'), path.join(p.backupRoot, 'src'));
      if (newMoved) await rename(path.join(p.stageRoot, 'src'), path.join(f.root, 'src'));
      assert.equal((await recoverPendingUpdate(f.root))?.phase, 'rolled-back');
      assert.equal(await readFile(path.join(f.root, 'src/server/index.ts'), 'utf8'), '0.1.0\n');
      assert.equal(await recoverPendingUpdate(f.root), null);
      await preserved(f.root);
    } finally { await rm(f.directory, {recursive: true, force: true}); }
  });
});
test('a real abrupt process death between rename and flush is recoverable', async () => {
  const f = await fixture();
  try {
    await stageUpdateJob({installRoot: f.root, jobId: f.jobId}); await prepareUpdateHandoff(f.root, f.jobId);
    const moduleURL = new URL('../scripts/update-core.mjs', import.meta.url).href;
    const script = `import {applyStagedUpdate} from ${JSON.stringify(moduleURL)};
await applyStagedUpdate({installRoot:process.argv[1],jobId:process.argv[2],
checkpoint(){process.exit(73)}});`;
    const code = await new Promise<number | null>((resolve, reject) => {
      const child = spawn(process.execPath, ['--input-type=module', '-e', script, f.root, f.jobId], {stdio: 'pipe'});
      let stderr = ''; child.stderr.on('data', data => { stderr += data; });
      child.once('error', reject); child.once('exit', code => {
        if (code !== 73) reject(new Error(stderr)); else resolve(code);
      });
    });
    assert.equal(code, 73);
    assert.equal((await recoverPendingUpdate(f.root))?.phase, 'rolled-back');
    assert.equal(await readFile(path.join(f.root, 'src/server/index.ts'), 'utf8'), '0.1.0\n');
    await preserved(f.root);
  } finally { await rm(f.directory, {recursive: true, force: true}); }
});
test('invalid recovery paths and a live helper lock are refused', async () => {
  const f = await fixture();
  try {
    const unlock = await acquireHelperLock(f.root);
    await assert.rejects(acquireHelperLock(f.root), /BUSY/);
    await unlock();
    await atomicJSON(updatePaths(f.root, f.jobId).recovery, {schema: 1, jobId: '../../escape'});
    await assert.rejects(recoverPendingUpdate(f.root), /INVALID_JOB_ID/);
    await preserved(f.root);
  } finally { await rm(f.directory, {recursive: true, force: true}); }
});

// Windows refuses a rename with EPERM/EBUSY while an antivirus or a concurrent reader holds the file
// without FILE_SHARE_DELETE (CI run 47397150972: helper-fixture.log, atomicJSON). The refusal is
// reproduced on every platform by failing the rename itself.
function renameRefusal(code: string, source: unknown, destination: unknown) {
  return Object.assign(new Error(`${code}: operation not permitted, rename '${source}' -> '${destination}'`),
    {code, errno: -4048, syscall: 'rename'});
}
// update-core.mjs binds the builtin rename and timer live: swapping them on the CommonJS module and
// calling syncBuiltinESMExports() reaches that binding, exactly like the spawn mock above. Waits are
// not slept: the budget is asserted on the requested delays and on renameWithRetry itself.
async function withRefusedRenames<T>(t: TestContext, refuse: (source: string, destination: string) => string | false,
  run: (renames: Array<[string, string]>, waits: number[]) => Promise<T>): Promise<T> {
  const realRename = fsPromises.rename, realSleep = timersPromises.setTimeout;
  const renames: Array<[string, string]> = [], waits: number[] = [];
  t.mock.method(fsPromises, 'rename', async (source: PathLike, destination: PathLike) => {
    const pair: [string, string] = [String(source), String(destination)];
    renames.push(pair);
    const code = refuse(pair[0], pair[1]);
    if (code) throw renameRefusal(code, source, destination);
    return realRename(source, destination);
  });
  t.mock.method(timersPromises, 'setTimeout', async (ms: number) => { waits.push(ms); return realSleep(0); });
  syncBuiltinESMExports();
  try { return await run(renames, waits); }
  finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
}
async function leftoverTemporaryFiles(directory: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(directory, {withFileTypes: true})) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) found.push(...await leftoverTemporaryFiles(full));
    else if (entry.name.endsWith('.tmp')) found.push(full);
  }
  return found;
}
test('renameWithRetry retries only Windows-transient refusals and stays within a bounded budget', async () => {
  const refusal = (code: string) => renameRefusal(code, 'job.json.0297fc7d5c6dddcb.tmp', 'job.json');
  const transient = ['EPERM', 'EBUSY', 'EACCES'];
  // N refusals then success: one rename per attempt, one delay between attempts only.
  for (const codes of [['EPERM'], ['EPERM', 'EPERM'], transient]) {
    const attempts: Array<[string, string]> = [], waits: number[] = [];
    await renameWithRetry(async (source, destination) => {
      attempts.push([source, destination]);
      if (attempts.length <= codes.length) throw refusal(codes[attempts.length - 1]);
    }, 'job.json.tmp', 'job.json', {attempts: 10, delayMs: 5, sleep: async ms => { waits.push(ms); }});
    assert.deepEqual(attempts, Array.from({length: codes.length + 1}, () => ['job.json.tmp', 'job.json']));
    assert.deepEqual(waits, Array.from({length: codes.length}, () => 5));
  }
  // A persistent refusal stops after exactly `attempts` renames, without a trailing delay, and
  // rethrows the last error itself.
  for (const code of transient) {
    const thrown: Error[] = [], waits: number[] = [];
    await assert.rejects(renameWithRetry(async () => { thrown.push(refusal(code)); throw thrown.at(-1); },
      'job.json.tmp', 'job.json', {attempts: 4, delayMs: 5, sleep: async ms => { waits.push(ms); }}),
      error => error === thrown.at(-1));
    assert.equal(thrown.length, 4); assert.deepEqual(waits, [5, 5, 5]);
  }
  // Any other error is final: one rename, no delay.
  for (const failure of [refusal('ENOENT'), refusal('ENOSPC'), new Error('no code')]) {
    let attempts = 0; const waits: number[] = [];
    await assert.rejects(renameWithRetry(async () => { attempts++; throw failure; },
      'job.json.tmp', 'job.json', {attempts: 4, delayMs: 5, sleep: async ms => { waits.push(ms); }}),
      error => error === failure);
    assert.equal(attempts, 1); assert.deepEqual(waits, []);
  }
  // Default policy: bounded attempts, at most 3 s of waiting, real delays between attempts.
  {
    let attempts = 0, waited = 0;
    await assert.rejects(renameWithRetry(async () => { attempts++; throw refusal('EPERM'); }, 'job.json.tmp', 'job.json',
      {sleep: async ms => { waited += ms; }}), {code: 'EPERM'});
    assert.ok(attempts >= 2 && attempts <= 100, `${attempts} attempts`);
    assert.ok(waited > 0 && waited <= 3000, `${waited} ms of waiting`);
    const started = Date.now();
    await assert.rejects(renameWithRetry(async () => { throw refusal('EPERM'); }, 'job.json.tmp', 'job.json',
      {attempts: 3, delayMs: 10}), {code: 'EPERM'});
    assert.ok(Date.now() - started >= 20, 'the default sleep really waits between attempts');
  }
});
test('atomicJSON survives transient rename refusals without a partial, stale or leftover file', async t => {
  const directory = await temp(), file = path.join(directory, 'job.json');
  const intact = async () => {
    assert.deepEqual(await readdir(directory), ['job.json'], 'no temporary file is left behind');
    if (process.platform !== 'win32') assert.equal((await lstat(file)).mode & 0o777, 0o600, 'the 0o600 temporary mode survives the rename');
  };
  try {
    await writeFile(file, JSON.stringify({phase: 'draining'}) + '\n');
    const before = await lstat(file);
    // The CI failure: the helper records SUPERVISOR_EXIT_TIMEOUT while the journal is being read.
    let refusals = 2;
    await withRefusedRenames(t, () => refusals-- > 0 ? 'EPERM' : false, async (renames, waits) => {
      await atomicJSON(file, {phase: 'draining', errorCode: 'SUPERVISOR_EXIT_TIMEOUT'});
      assert.equal(renames.length, 3, 'the rename is retried');
      assert.ok(renames.every(([source, destination]) => destination === file && source === renames[0][0]),
        'the same written temporary is renamed again');
      assert.equal(waits.length, renames.length - 1); assert.ok(waits.every(ms => ms > 0));
    });
    assert.equal(await readFile(file, 'utf8'), JSON.stringify({phase: 'draining', errorCode: 'SUPERVISOR_EXIT_TIMEOUT'}) + '\n');
    if (process.platform !== 'win32') assert.notEqual((await lstat(file)).ino, before.ino, 'replaced by the temporary, never rewritten');
    await intact();
    // A persistent refusal exhausts the budget, rethrows the last error, and leaves the destination
    // and its directory exactly as they were.
    const kept = await lstat(file), content = await readFile(file, 'utf8');
    await withRefusedRenames(t, () => 'EPERM', async (renames, waits) => {
      await assert.rejects(atomicJSON(file, {phase: 'switching'}), {code: 'EPERM', syscall: 'rename'});
      assert.ok(renames.length >= 2 && renames.length <= 100, `${renames.length} attempts`);
      assert.equal(waits.length, renames.length - 1, 'no wait after the last attempt');
      assert.ok(waits.reduce((sum, ms) => sum + ms, 0) <= 3000, 'bounded budget');
    });
    const after = await lstat(file);
    assert.equal(await readFile(file, 'utf8'), content, 'never a partial write');
    assert.deepEqual([after.ino, after.size, after.mtimeMs], [kept.ino, kept.size, kept.mtimeMs], 'destination untouched');
    await intact();
    // A non-transient error fails fast, with the same cleanup.
    await withRefusedRenames(t, () => 'ENOENT', async (renames, waits) => {
      await assert.rejects(atomicJSON(file, {phase: 'failed'}), {code: 'ENOENT'});
      assert.equal(renames.length, 1); assert.deepEqual(waits, []);
    });
    assert.equal(await readFile(file, 'utf8'), content);
    await intact();
  } finally { await rm(directory, {recursive: true, force: true}); }
});
test('handoff, apply and rollback complete when every one of their atomic renames is refused once', async t => {
  for (const healthy of [true, false]) await t.test(healthy ? 'commit' : 'rollback', async t => {
    const f = await fixture(), p = updatePaths(f.root, f.jobId);
    try {
      await stageUpdateJob({installRoot: f.root, jobId: f.jobId});
      // Every rename operation (rescue runtime, journal and marker writes, managed paths) is refused
      // on its first attempt, cycling through the transient codes, then must succeed on its retry.
      const codes = ['EPERM', 'EBUSY', 'EACCES']; let next = 0, pending = true;
      let renames: Array<[string, string]> = [];
      await withRefusedRenames(t, () => {
        if (!pending) { pending = true; return false; }
        pending = false; return codes[next++ % codes.length];
      }, async attempted => {
        renames = attempted;
        await prepareUpdateHandoff(f.root, f.jobId);
        const applying = applyStagedUpdate({installRoot: f.root, jobId: f.jobId, startAndCheck: async () => {
          if (!healthy) throw new Error('health failed');
          return {healthy: true};
        }});
        if (healthy) assert.equal((await applying).phase, 'committed');
        else await assert.rejects(applying, /health failed/);
      });
      assert.equal((await readUpdateJob(f.root, f.jobId)).phase, healthy ? 'committed' : 'rolled-back');
      assert.equal(JSON.parse(await readFile(path.join(f.root, 'package.json'), 'utf8')).version, healthy ? '0.2.0' : '0.1.0');
      assert.equal(await readFile(path.join(f.root, 'NODE-LICENSE'), 'utf8'), `${healthy ? '0.2.0' : '0.1.0'}\n`);
      await preserved(f.root);
      await assert.rejects(lstat(p.recovery), {code: 'ENOENT'});
      assert.deepEqual(await leftoverTemporaryFiles(path.join(f.root, '.local')), []);
      // Each operation is exactly one refused attempt followed by the same rename succeeding.
      assert.ok(renames.length >= 10, `${renames.length} rename attempts`);
      assert.equal(renames.length % 2, 0);
      for (let i = 0; i < renames.length; i += 2) assert.deepEqual(renames[i], renames[i + 1]);
      const retried = new Set(renames.filter((_, i) => i % 2 === 0).map(([, destination]) => destination));
      for (const expected of [p.rescueNode, p.recovery, p.journal, path.join(p.backupRoot, 'package.json'), path.join(f.root, 'package.json')])
        assert.ok(retried.has(expected), `${expected} must be retried`);
    } finally { await rm(f.directory, {recursive: true, force: true}); }
  });
});

// This is a fixture application, NOT a production bypass. It is supplied as the
// application payload and uses real Node processes, HTTP, IPC and runtime files.
const fixtureSupervisor = `
import http from 'node:http';
import {readFile,writeFile} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
export async function runSupervisor(){
 const root=process.cwd(),local=path.join(root,'.local');
 const {version}=JSON.parse(await readFile(path.join(root,'package.json'),'utf8'));
 const instanceId=process.env.FT_NEXT_EXPECTED_INSTANCE||randomBytes(24).toString('hex');
 let bad=false;try{bad=(await readFile(path.join(local,'health-fail-version'),'utf8'))===version}catch{}
 const server=http.createServer((req,res)=>{
  if(req.url==='/__test_stop'){
   res.end(JSON.stringify({pid:process.pid,instanceId}),()=>{
    server.close(()=>process.exit(0));server.closeIdleConnections();
   });return;
  }
  res.setHeader('Content-Type','application/json');
  res.end(JSON.stringify({app:'Ft_Next',status:bad?'broken':'ok',appVersion:version,instanceId,pid:process.pid}));
 });
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(Number(process.env.FT_NEXT_PORT),'127.0.0.1',resolve)});
 await writeFile(path.join(local,'fixture-instance.json'),JSON.stringify({pid:process.pid,node:process.execPath,version,instanceId}));
 const closed=new Promise(resolve=>server.once('close',resolve));
 process.on('message',m=>{if(m?.type==='supervisor-stop'){server.close();if(process.connected)process.disconnect()}});
 if(bad)setTimeout(()=>{server.close();if(process.connected)process.disconnect()},300);
 await closed;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)
 runSupervisor().catch(e=>{console.error(e);process.exitCode=1});
`;
async function freePort() {
  const server = createServer();
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No port');
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return address.port;
}
async function fixtureDiagnostics(root: string, jobId: string, helperPid?: number) {
  const details: Record<string, unknown> = {};
  try { details.job = await readUpdateJob(root, jobId); } catch (error: any) { details.jobError = error.code ?? error.message; }
  const liveness = (pid: number) => {
    if (!Number.isSafeInteger(pid) || pid <= 0) return 'invalid-pid';
    try { process.kill(pid, 0); return 'exists'; }
    catch (error: any) { return error.code === 'ESRCH' ? 'exited' : `unknown:${error.code}`; }
  };
  if (helperPid) details.helper = {pid: helperPid, liveness: liveness(helperPid)};
  for (const name of ['helper-exit.json', 'fixture-instance.json']) {
    try {
      const info = JSON.parse(await readFile(path.join(root, '.local', name), 'utf8'));
      details[name] = {pid: info.pid, code: info.code, version: info.version,
        instanceId: info.instanceId, liveness: liveness(info.pid)};
    } catch (error: any) { details[name] = error.code ?? error.message; }
  }
  for (const name of ['helper-fixture.log', 'update-helper.log', 'update-supervisor.log']) {
    let handle: Awaited<ReturnType<typeof open>> | undefined;
    try {
      handle = await open(path.join(root, '.local', name), 'r');
      const size = (await handle.stat()).size, bytes = Buffer.alloc(Math.min(size, 4096));
      await handle.read(bytes, 0, bytes.length, Math.max(0, size - bytes.length));
      details[name] = bytes.toString('utf8');
    } catch (error: any) { if (error.code !== 'ENOENT') details[name] = error.code ?? error.message; }
    finally { await handle?.close(); }
  }
  return JSON.stringify(details);
}
async function waitHealth(port: number, version: string, diagnostics?: () => Promise<string>) {
  for (let i = 0; i < 100; i++) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/health`, {signal: AbortSignal.timeout(300)});
      const data = await response.json() as any;
      if (data.status === 'ok' && data.appVersion === version) return data;
    } catch {}
    await delay(100);
  }
  throw new Error(`Fixture health timeout ${version}${diagnostics ? `: ${await diagnostics()}` : ''}`);
}
async function waitOwnedPidExit(pid: number, timeoutMs = 10_000) {
  if (!Number.isSafeInteger(pid) || pid <= 0 || pid === process.pid) throw new Error('Invalid owned fixture PID');
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { process.kill(pid, 0); }
    catch (error: any) { if (error.code === 'ESRCH') return; throw error; }
    if (process.platform === 'linux') {
      // Orphaned zombies have exited and released cwd/executable handles, but
      // minimal container init processes do not necessarily reap them promptly.
      try {
        const status = await readFile(`/proc/${pid}/stat`, 'utf8');
        if (status.slice(status.lastIndexOf(')') + 2).startsWith('Z ')) return;
      } catch (error: any) {
        // The process may vanish between kill(0) and the read: ENOENT or ESRCH.
        if (error.code === 'ENOENT' || error.code === 'ESRCH') return;
        throw error;
      }
    }
    await delay(25);
  }
  throw new Error(`Owned fixture PID ${pid} has not exited; refusing directory cleanup`);
}
async function stopFixture(port: number | undefined, root: string) {
  let instance: {pid: number; instanceId: string};
  try { instance = JSON.parse(await readFile(path.join(root, '.local/fixture-instance.json'), 'utf8')); }
  catch (error: any) { if (error.code === 'ENOENT') return; throw error; }
  if (port !== undefined) {
    let health: Response | undefined;
    try { health = await fetch(`http://127.0.0.1:${port}/api/health`, {signal: AbortSignal.timeout(1000)}); } catch {}
    if (health) {
      const identity = await health.json() as typeof instance;
      assert.equal(identity.pid, instance.pid, 'do not send stop to a reused port/foreign process');
      assert.equal(identity.instanceId, instance.instanceId);
      let reply: Response | undefined;
      try { reply = await fetch(`http://127.0.0.1:${port}/__test_stop`, {signal: AbortSignal.timeout(1000)}); } catch {}
      if (reply) {
        const identity = await reply.json() as typeof instance;
        assert.equal(identity.pid, instance.pid, 'stop endpoint must be the recorded fixture process');
        assert.equal(identity.instanceId, instance.instanceId, 'never stop a reused port/foreign instance');
      }
    }
  }
  await waitOwnedPidExit(instance.pid);
}
async function stopOwnedChild(child: ReturnType<typeof spawn> | undefined) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise<void>(resolve => child.once('exit', () => resolve()));
  if (child.connected) child.send({type: 'supervisor-stop'}, () => {});
  await Promise.race([exited, delay(500)]);
  if (child.exitCode === null && child.signalCode === null) child.kill(); // only our ChildProcess handle
  await Promise.race([exited, delay(5000)]);
  if (child.exitCode === null && child.signalCode === null) throw new Error(`Owned child ${child.pid} did not exit`);
}
async function cleanupRealFixture(f: {root: string; directory: string; jobId: string}, port: number | undefined,
  children: Array<ReturnType<typeof spawn> | undefined> = [], helperPids: number[] = []) {
  try {
    for (const child of children) await stopOwnedChild(child);
    // Helper PID came directly from our handoff parent's private IPC. We only
    // wait: never kill an orphan by a PID read from a file or reused by the OS.
    for (const pid of helperPids) await waitOwnedPidExit(pid, 20_000);
    try {
      const owner = JSON.parse(await readFile(path.join(f.root, '.local/updater.lock/owner.json'), 'utf8'));
      await waitOwnedPidExit(owner.pid, 20_000);
    } catch (error: any) { if (error.code !== 'ENOENT') throw error; }
    await stopFixture(port, f.root);
    await rm(f.directory, {recursive: true, force: true, maxRetries: 8, retryDelay: 100});
  } catch (error: any) {
    throw new Error(`Fixture cleanup failed (${error.code ?? error.message}): ${await fixtureDiagnostics(f.root, f.jobId)}`, {cause: error});
  }
}
async function realFixture() {
  const f = await fixture();
  for (const root of [f.root, f.next]) {
    await file(root, 'scripts/supervisor.mjs', fixtureSupervisor);
    // Bootstrap's post-recovery imports are test modules, not production hooks.
    await file(root, 'scripts/update-core.mjs',
      'export async function inspectInstallation(){return {}};export async function recoverPendingUpdate(){return null}');
    const node = path.join(root, platform === 'win32-x64' ? 'runtime/node.exe' : 'runtime/bin/node');
    await copyFile(process.execPath, node); await chmod(node, 0o755);
  }
  await copyFile(new URL('../bootstrap.mjs', import.meta.url), path.join(f.root, 'bootstrap.mjs'));
  await rm(f.archivePath);
  await createUpdateBundle({sourceRoot: f.next, destination: f.archivePath, version: '0.2.0', platform});
  await stageUpdateJob({installRoot: f.root, jobId: f.jobId});
  return f;
}
async function handoffParent(f: {root: string; directory: string; jobId: string}, handoff: {node: string; helper: string},
  env: NodeJS.ProcessEnv, {delayExitMs = 0, timeoutMs}: {delayExitMs?: number; timeoutMs?: number} = {}) {
  let entry = handoff.helper;
  if (timeoutMs !== undefined) {
    entry = path.join(f.directory, 'bounded-helper-entry.mjs');
    await writeFile(entry, `
import {runUpdateHelper} from ${JSON.stringify(pathToFileURL(handoff.helper).href)};
await runUpdateHelper(process.argv[2],process.argv[3],{parentExitTimeoutMs:${timeoutMs}});`);
  }
  // Record normal Node termination. A Windows Job Object kill does not run
  // this hook, even if the helper managed to commit before it was terminated.
  const exitRecorder = path.join(f.directory, 'helper-exit-recorder.mjs');
  await writeFile(exitRecorder, `
import {writeFileSync} from 'node:fs';
process.once('exit',code=>writeFileSync(${JSON.stringify(path.join(f.root, '.local/helper-exit.json'))},
 JSON.stringify({pid:process.pid,code})));`);
  const bridge = path.join(f.directory, 'handoff-parent.mjs');
  await writeFile(bridge, `
import {spawn} from 'node:child_process';
import {openSync,closeSync} from 'node:fs';
const log=openSync(${JSON.stringify(path.join(f.root, '.local/helper-fixture.log'))},'a');
const child=spawn(${JSON.stringify(handoff.node)},['--import',${JSON.stringify(pathToFileURL(exitRecorder).href)},${JSON.stringify(entry)},${JSON.stringify(f.root)},${JSON.stringify(f.jobId)}],
 {cwd:${JSON.stringify(f.root)},env:process.env,detached:true,windowsHide:true,stdio:['ignore',log,log,'ipc']});
closeSync(log);
child.on('error',e=>{console.error(e);process.exit(1)});
child.on('message',m=>{if(m?.type==='helper-ready')process.send({type:'helper-ready',helperPid:child.pid,node:${JSON.stringify(handoff.node)},helper:${JSON.stringify(handoff.helper)}})});
process.on('message',m=>{
 if(m?.type==='begin'){
  child.send({type:'helper-apply',supervisorPid:process.pid});
  child.disconnect();child.unref();
  process.send({type:'helper-disconnected'});
  setTimeout(()=>process.exit(0),${delayExitMs});
 }
});`);
  // The real parent owns the active runtime executable, exactly like production.
  const parent = spawn(path.join(f.root, platform === 'win32-x64' ? 'runtime/node.exe' : 'runtime/bin/node'),
    [bridge], {cwd: f.root, env, stdio: ['ignore', 'pipe', 'pipe', 'ipc']});
  let errors = ''; parent.stderr!.on('data', data => { errors = (errors + data).slice(-4096); }); parent.stdout!.resume();
  const closed = new Promise<number | null>((resolve, reject) => { parent.once('exit', resolve); parent.once('error', reject); });
  const ready = await new Promise<any>((resolve, reject) => {
    parent.once('message', message => resolve(message)); parent.once('error', reject);
    parent.once('exit', code => reject(new Error(`Handoff parent exited ${code}: ${errors}`)));
  });
  assert.equal(ready.type, 'helper-ready');
  assert.ok(Number.isSafeInteger(ready.helperPid) && ready.helperPid > 0, 'private IPC must identify the owned helper');
  return {parent, ready, closed, errors: () => errors, begin: () => new Promise<void>((resolve, reject) => {
    parent.once('message', message => (message as any)?.type === 'helper-disconnected' ? resolve() : reject(new Error('Bad disconnect')));
    parent.send!({type: 'begin'}, error => { if (error) reject(error); });
  })};
}
test('real helper waits beyond 200ms for runtime-owning parent exit, then supervisor survives helper exit', {timeout: 120_000}, async () => {
  const f = await realFixture(), port = await freePort();
  const env = {...process.env, FT_NEXT_PORT: String(port)};
  let old: ReturnType<typeof spawn> | undefined, helper: ReturnType<typeof spawn> | undefined;
  let ownedHelperPid: number | undefined;
  try {
    const oldNode = path.join(f.root, platform === 'win32-x64' ? 'runtime/node.exe' : 'runtime/bin/node');
    old = spawn(oldNode, [path.join(f.root, 'scripts/supervisor.mjs')], {cwd: f.root, env, stdio: ['ignore', 'pipe', 'pipe', 'ipc']});
    const oldClosed = new Promise(resolve => old!.once('exit', resolve));
    const initial = await waitHealth(port, '0.1.0', () => fixtureDiagnostics(f.root, f.jobId));
    const handoff = await prepareUpdateHandoff(f.root, f.jobId);
    const bridge = await handoffParent(f, handoff, env, {delayExitMs: 700});
    helper = bridge.parent;
    ownedHelperPid = bridge.ready.helperPid;
    assert.equal(bridge.ready.node, updatePaths(f.root, f.jobId).rescueNode);
    assert.ok(handoff.helper.startsWith(path.join(f.root, '.local', 'updates')));
    old.send!({type: 'supervisor-stop'}); await oldClosed;
    await bridge.begin();
    await delay(300);
    assert.equal(helper.exitCode, null, 'parent still owns active runtime after IPC disconnect');
    await assert.rejects(lstat(updatePaths(f.root, f.jobId).backupRoot), {code: 'ENOENT'});
    assert.equal(JSON.parse(await readFile(path.join(f.root, 'package.json'), 'utf8')).version, '0.1.0');
    assert.equal((await readUpdateJob(f.root, f.jobId)).phase, 'draining');
    assert.equal(await bridge.closed, 0, bridge.errors());
    const diagnostic = () => fixtureDiagnostics(f.root, f.jobId, ownedHelperPid);
    try { await waitOwnedPidExit(ownedHelperPid!); }
    catch (error) { throw new Error(`Helper must terminate before survival checks (${(error as Error).message}): ${await diagnostic()}`, {cause: error}); }
    let receipt;
    try { receipt = JSON.parse(await readFile(path.join(f.root, '.local/helper-exit.json'), 'utf8')); }
    catch (error) { throw new Error(`Missing normal helper exit receipt: ${await diagnostic()}`, {cause: error}); }
    assert.deepEqual(receipt, {pid: ownedHelperPid, code: 0}, await diagnostic());
    const sampleHealth = async () => {
      try {
        const response = await fetch(`http://127.0.0.1:${port}/api/health`, {signal: AbortSignal.timeout(1000)});
        assert.equal(response.status, 200);
        const data = await response.json() as any;
        assert.equal(data.status, 'ok');
        assert.equal(data.appVersion, '0.2.0');
        return data;
      } catch (error) {
        throw new Error(`Committed supervisor must survive normal helper exit: ${await diagnostic()}`, {cause: error});
      }
    };
    const latest = await sampleHealth();
    const stableSince = Date.now();
    for (let i = 0; i < 5; i++) {
      await delay(200);
      const sample = await sampleHealth(); // no retries/relaunch during the survival assertion
      assert.equal(sample.instanceId, latest.instanceId, await diagnostic());
      assert.equal(sample.pid, latest.pid, await diagnostic());
    }
    assert.ok(Date.now() - stableSince >= 1000, 'observe the same instance for >= 1s AFTER helper termination');
    assert.notEqual(latest.instanceId, initial.instanceId);
    assert.match(latest.instanceId, /^[a-f0-9]{48}$/);
    assert.equal((await readUpdateJob(f.root, f.jobId)).phase, 'committed', await diagnostic());
    const instance = JSON.parse(await readFile(path.join(f.root, '.local/fixture-instance.json'), 'utf8'));
    assert.equal(path.resolve(instance.node).toLowerCase(), path.resolve(oldNode).toLowerCase());
    // Stable bootstrap is a real file in this fixture, unlike the unit fixtures.
    assert.equal(await readFile(path.join(f.root, '.local/db.json'), 'utf8'), '{"password":"secret"}');
    assert.equal(await readFile(path.join(f.root, '.local/browser-profile/persistent'), 'utf8'), 'cookies');
  } finally {
    await cleanupRealFixture(f, port, [old, helper], ownedHelperPid ? [ownedHelperPid] : []);
  }
});
test('real bad-health target exits, helper rolls runtime back and restarts old version', {timeout: 120_000}, async () => {
  const f = await realFixture(), port = await freePort();
  let helper: ReturnType<typeof spawn> | undefined;
  let ownedHelperPid: number | undefined;
  try {
    await file(f.root, '.local/health-fail-version', '0.2.0');
    const handoff = await prepareUpdateHandoff(f.root, f.jobId);
    const bridge = await handoffParent(f, handoff, {...process.env, FT_NEXT_PORT: String(port)});
    helper = bridge.parent;
    ownedHelperPid = bridge.ready.helperPid;
    await bridge.begin(); assert.equal(await bridge.closed, 0, bridge.errors());
    for (let i = 0; i < 100 && (await readUpdateJob(f.root, f.jobId)).phase !== 'rolled-back'; i++) await delay(50);
    assert.equal((await readUpdateJob(f.root, f.jobId)).phase, 'rolled-back', await fixtureDiagnostics(f.root, f.jobId));
    await waitHealth(port, '0.1.0', () => fixtureDiagnostics(f.root, f.jobId));
    assert.equal(await readFile(path.join(f.root, '.local/db.json'), 'utf8'), '{"password":"secret"}');
  } finally {
    await cleanupRealFixture(f, port, [helper], ownedHelperPid ? [ownedHelperPid] : []);
  }
});
test('parent exit timeout preserves recovery and changes no managed file, without killing parent', {timeout: 120_000}, async () => {
  const f = await realFixture();
  let parent: ReturnType<typeof spawn> | undefined;
  let ownedHelperPid: number | undefined;
  try {
    const handoff = await prepareUpdateHandoff(f.root, f.jobId);
    // Two separate windows: the helper times out after 100ms while the parent keeps owning the
    // runtime for 20s, and the journal is observed for up to 10s on a loaded runner, so the
    // parent's scheduled exit (asserted below) can never race the observation or its assertions.
    const bridge = await handoffParent(f, handoff, process.env, {delayExitMs: 20_000, timeoutMs: 100});
    parent = bridge.parent;
    ownedHelperPid = bridge.ready.helperPid;
    await bridge.begin();
    let job = await readUpdateJob(f.root, f.jobId);
    const deadline = Date.now() + 10_000;
    while (!job.errorCode && Date.now() < deadline) { await delay(20); job = await readUpdateJob(f.root, f.jobId); }
    assert.equal(job.errorCode, 'SUPERVISOR_EXIT_TIMEOUT', await fixtureDiagnostics(f.root, f.jobId, ownedHelperPid));
    assert.equal(job.phase, 'draining');
    assert.equal(parent.exitCode, null, 'timeout never kills the runtime-owning parent');
    await assert.rejects(lstat(updatePaths(f.root, f.jobId).backupRoot), {code: 'ENOENT'});
    assert.equal(JSON.parse(await readFile(path.join(f.root, 'package.json'), 'utf8')).version, '0.1.0');
    assert.equal(JSON.parse(await readFile(updatePaths(f.root, f.jobId).recovery, 'utf8')).jobId, f.jobId);
    assert.equal(await bridge.closed, 0, bridge.errors());
    assert.match(await readFile(path.join(f.root, '.local/helper-fixture.log'), 'utf8'), /SUPERVISOR_EXIT_TIMEOUT/);
    assert.equal((await recoverPendingUpdate(f.root))?.phase, 'rolled-back');
    assert.equal(await readFile(path.join(f.root, '.local/db.json'), 'utf8'), '{"password":"secret"}');
  } finally { await cleanupRealFixture(f, undefined, [parent], ownedHelperPid ? [ownedHelperPid] : []); }
});
test('real bootstrap recovers using rescue Node when active runtime is missing', {timeout: 120_000}, async () => {
  const f = await realFixture(), port = await freePort();
  let bootstrap: ReturnType<typeof spawn> | undefined;
  try {
    const handoff = await prepareUpdateHandoff(f.root, f.jobId), p = updatePaths(f.root, f.jobId);
    await mkdir(p.backupRoot);
    const journal = JSON.parse(await readFile(p.journal, 'utf8'));
    await atomicJSON(p.journal, {...journal, phase: 'switching', moves: [
      {relativePath: 'runtime', hadOld: true, hasNew: true, oldMoved: false, newMoved: false},
    ]});
    await rename(path.join(f.root, 'runtime'), path.join(p.backupRoot, 'runtime'));
    await assert.rejects(lstat(path.join(f.root, 'runtime')), {code: 'ENOENT'});
    bootstrap = spawn(handoff.node, [path.join(f.root, 'bootstrap.mjs')], {cwd: f.root,
      env: {...process.env, FT_NEXT_PORT: String(port)}, stdio: ['ignore', 'pipe', 'pipe']});
    let errors = ''; bootstrap.stderr!.on('data', data => { errors += data; });
    const code = await new Promise((resolve, reject) => { bootstrap!.once('exit', resolve); bootstrap!.once('error', reject); });
    assert.equal(code, 0, errors);
    await waitHealth(port, '0.1.0', () => fixtureDiagnostics(f.root, f.jobId));
    assert.equal((await readUpdateJob(f.root, f.jobId)).phase, 'rolled-back');
    const instance = JSON.parse(await readFile(path.join(f.root, '.local/fixture-instance.json'), 'utf8'));
    assert.equal(path.resolve(instance.node).toLowerCase(),
      path.resolve(f.root, platform === 'win32-x64' ? 'runtime/node.exe' : 'runtime/bin/node').toLowerCase());
    assert.equal(await readFile(path.join(f.root, '.local/db.json'), 'utf8'), '{"password":"secret"}');
  } finally {
    await cleanupRealFixture(f, port, [bootstrap]);
  }
});
test('real runSupervisor awaits full handoff when its server exits immediately after quiescent', {timeout: 120_000}, async () => {
  const f = await realFixture(), port = await freePort();
  let supervisor: ReturnType<typeof spawn> | undefined;
  try {
    const serverScript = path.join(f.directory, 'old-server.mjs');
    await writeFile(serverScript, `
import http from 'node:http';
const server=http.createServer((req,res)=>{
 res.setHeader('Content-Type','application/json');
 res.end(JSON.stringify({app:'Ft_Next',status:'ok',appVersion:'0.1.0',instanceId:process.env.FT_NEXT_INSTANCE_ID}));
});
server.listen(Number(process.env.FT_NEXT_PORT),'127.0.0.1',()=>{
 setTimeout(()=>process.send({type:'update-apply',jobId:process.env.FT_NEXT_TEST_JOB_ID}),500);
});
process.on('message',m=>{
 if(m.type==='update-drain')server.close(()=>{
  process.send({type:'quiescent',jobId:m.jobId},()=>process.exit(0));
 });
 if(m.type==='shutdown')server.close(()=>process.exit(0));
});`);
    const harness = path.join(f.directory, 'supervisor-harness.mjs');
    const moduleURL = new URL('../scripts/supervisor.mjs', import.meta.url).href;
    await writeFile(harness, `
import {runSupervisor} from ${JSON.stringify(moduleURL)};
import {spawn} from 'node:child_process';
await runSupervisor({
 detach:false,
 installRoot:process.argv[2],
 probePodman:()=>({argsPrefix:[]}),
 prepareServices:async()=>{},
 openBrowser:()=>{},
 spawnServer:({node,installRoot,env})=>spawn(node,[${JSON.stringify(serverScript)}],{
  cwd:installRoot,env,stdio:['ignore','inherit','inherit','ipc']
 })
});`);
    const activeNode = path.join(f.root, platform === 'win32-x64' ? 'runtime/node.exe' : 'runtime/bin/node');
    supervisor = spawn(activeNode, [harness, f.root], {cwd: f.root,
      env: {...process.env, FT_NEXT_PORT: String(port), FT_NEXT_NO_BROWSER: '1', FT_NEXT_TEST_JOB_ID: f.jobId},
      stdio: ['ignore', 'pipe', 'pipe']});
    let errors = ''; supervisor.stderr!.on('data', data => { errors += data; });
    const completed = new Promise<number | null>((resolve, reject) => {
      supervisor!.once('exit', resolve); supervisor!.once('error', reject);
    });
    assert.equal(await completed, 0, errors);
    await waitHealth(port, '0.2.0', () => fixtureDiagnostics(f.root, f.jobId));
    // Health may arrive a few milliseconds before the helper's journal commit.
    for (let i = 0; i < 100 && (await readUpdateJob(f.root, f.jobId)).phase !== 'committed'; i++) await delay(50);
    assert.equal((await readUpdateJob(f.root, f.jobId)).phase, 'committed');
    await assert.rejects(lstat(path.join(f.root, '.local/supervisor.lock')), {code: 'ENOENT'});
    assert.equal(await readFile(path.join(f.root, '.local/db.json'), 'utf8'), '{"password":"secret"}');
    assert.equal(errors, '');
  } finally {
    await cleanupRealFixture(f, port, [supervisor]);
  }
});
test('real failed pool close restarts the old server without switching files or starting services twice', {timeout: 120_000}, async () => {
  const f = await realFixture(), port = await freePort();
  let supervisor: ReturnType<typeof spawn> | undefined;
  try {
    const serverScript = path.join(f.directory, 'bad-pool-server.mjs');
    await writeFile(serverScript, `
import http from 'node:http';
import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
const once=path.join(process.cwd(),'.local','restart-attempted');
const server=http.createServer((req,res)=>{
 res.setHeader('Content-Type','application/json');
 res.end(JSON.stringify({app:'Ft_Next',status:'ok',appVersion:'0.1.0',instanceId:process.env.FT_NEXT_INSTANCE_ID}));
});
server.listen(Number(process.env.FT_NEXT_PORT),'127.0.0.1',async()=>{
 let initial=false;try{await readFile(once)}catch{initial=true;await writeFile(once,'attempted')}
 if(initial)setTimeout(()=>process.send({type:'update-apply',jobId:process.env.FT_NEXT_TEST_JOB_ID}),500);
});
process.on('message',m=>{
 if(m.type==='update-drain')server.close(()=>{
  // Simulates a pool.end() that never resolves AFTER all work/listeners drained.
  new Promise(()=>{});
  process.send({type:'update-restart-old',jobId:m.jobId});
 });
 if(m.type==='shutdown'&&m.reason==='exit')process.exit(0);
});`);
    const harness = path.join(f.directory, 'restart-harness.mjs');
    await writeFile(harness, `
import {runSupervisor} from ${JSON.stringify(new URL('../scripts/supervisor.mjs', import.meta.url).href)};
import {spawn} from 'node:child_process';
import {appendFile} from 'node:fs/promises';
import path from 'node:path';
await runSupervisor({
 detach:false,
 installRoot:process.argv[2],probePodman:()=>({argsPrefix:[]}),openBrowser:()=>{},
 prepareServices:()=>appendFile(path.join(process.argv[2],'.local','service-starts'),'started\\n'),
 spawnServer:({node,installRoot,env})=>spawn(node,[${JSON.stringify(serverScript)}],{
  cwd:installRoot,env,stdio:['ignore','inherit','inherit','ipc']
 })
});`);
    const activeNode = path.join(f.root, platform === 'win32-x64' ? 'runtime/node.exe' : 'runtime/bin/node');
    supervisor = spawn(activeNode, [harness, f.root], {cwd: f.root,
      env: {...process.env, FT_NEXT_PORT: String(port), FT_NEXT_NO_BROWSER: '1', FT_NEXT_TEST_JOB_ID: f.jobId},
      stdio: ['ignore', 'pipe', 'pipe', 'ipc']});
    let errors = ''; supervisor.stderr!.on('data', data => { errors += data; });
    const completed = new Promise<number | null>((resolve, reject) => {
      supervisor!.once('exit', resolve); supervisor!.once('error', reject);
    });
    const initial = await waitHealth(port, '0.1.0', () => fixtureDiagnostics(f.root, f.jobId));
    let latest = initial;
    for (let i = 0; i < 100 && latest.instanceId === initial.instanceId; i++) {
      await delay(100); latest = await waitHealth(port, '0.1.0', () => fixtureDiagnostics(f.root, f.jobId));
    }
    assert.notEqual(latest.instanceId, initial.instanceId);
    assert.equal((await readUpdateJob(f.root, f.jobId)).phase, 'failed');
    assert.equal((await readUpdateJob(f.root, f.jobId)).errorCode, 'UPDATE_OLD_RESTART_REQUIRED');
    await assert.rejects(lstat(updatePaths(f.root, f.jobId).backupRoot), {code: 'ENOENT'});
    assert.equal(JSON.parse(await readFile(path.join(f.root, 'package.json'), 'utf8')).version, '0.1.0');
    assert.equal(await readFile(path.join(f.root, '.local/service-starts'), 'utf8'), 'started\n');
    assert.equal(await readFile(path.join(f.root, '.local/db.json'), 'utf8'), '{"password":"secret"}');
    supervisor.send!({type: 'supervisor-stop'});
    assert.equal(await completed, 0, errors);
    assert.equal(errors, '');
  } finally {
    await cleanupRealFixture(f, port, [supervisor]);
  }
});
