import assert from 'node:assert/strict';
import {test, type TestContext} from 'node:test';
import express from 'express';
import {request} from 'node:http';
import {mkdtemp, mkdir, rm, copyFile, writeFile, readFile, stat} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import os from 'node:os';
import path from 'node:path';
import {createUpdateRouter} from '../src/server/updates.js';
import {createUpdateService, installationSupport, publicJob, type PublicUpdateJob, type UpdateCore, type UpdateManifest, type UpdateService} from '../src/server/update-service.js';
import {createLifecycle, trackHandler} from '../src/server/lifecycle.js';
import {podmanArgs} from '../scripts/podman-target.mjs';

const id = 'a'.repeat(32), offerId = 'b'.repeat(64);
function rawRequest(url: string, headers: Record<string, string>, body?: string) {
  return new Promise<{status: number; json: () => unknown}>((resolve, reject) => {
    const req = request(url, {method: body === undefined ? 'GET' : 'POST', headers}, res => {
      let text = ''; res.setEncoding('utf8'); res.on('data', chunk => { text += chunk; });
      res.on('end', () => resolve({status: res.statusCode!, json: () => JSON.parse(text)}));
    });
    req.on('error', reject); req.end(body);
  });
}
async function api(t: TestContext, service: UpdateService, middleware?: express.RequestHandler) {
  const app = express();
  if (middleware) app.use(middleware);
  app.use('/api/updates', createUpdateRouter({service}));
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  t.after(async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); });
  const control = await fetch(`${origin}/api/updates/control`, {headers: {'Sec-Fetch-Site': 'same-origin'}});
  assert.equal(control.status, 200);
  assert.equal(control.headers.get('access-control-allow-origin'), null);
  const {token} = await control.json() as {token: string};
  const headers = {'Content-Type': 'application/json', Origin: origin, 'X-Ft-Next-Update-Token': token};
  return {origin, headers, token};
}
function stubService() {
  const calls: string[] = [];
  const service: UpdateService = {
    status: async () => ({currentVersion: '0.1.0', available: true, supported: true, offerId, cachedUntil: Date.now() + 1000}),
    prepare: async value => { calls.push(`prepare:${value}`); return id; },
    job: async value => { calls.push(`job:${value}`); return {id: value, targetVersion: '0.2.0', phase: 'staged'}; },
    apply: async value => { calls.push(`apply:${value}`); return value; },
  };
  return {service, calls};
}
test('local capability is per instance; consent prepare/status/apply use the exact public contract without a login', async t => {
  const {service, calls} = stubService();
  const {origin, headers, token} = await api(t, service);
  assert.match(token, /^[a-f0-9]{64}$/);
  const other = await api(t, service);
  assert.notEqual(token, other.token);
  const status = await fetch(`${origin}/api/updates`);
  assert.equal(status.headers.get('cache-control'), 'no-store');
  assert.equal((await status.json() as {offerId: string}).offerId, offerId);
  const prepare = await fetch(`${origin}/api/updates/prepare`, {method: 'POST', headers, body: JSON.stringify({offerId})});
  assert.equal(prepare.status, 202);
  assert.deepEqual(await prepare.json(), {jobId: id});
  const job = await fetch(`${origin}/api/updates/jobs/${id}`);
  assert.deepEqual(await job.json(), {id, targetVersion: '0.2.0', phase: 'staged'});
  const apply = await fetch(`${origin}/api/updates/apply`, {method: 'POST', headers, body: JSON.stringify({jobId: id})});
  assert.equal(apply.status, 202);
  assert.deepEqual(await apply.json(), {jobId: id});
  assert.deepEqual(calls, [`prepare:${offerId}`, `job:${id}`, `apply:${id}`]);
});
test('sensitive routes require exact Host/Origin, non-cross-site JSON, and the current instance capability', async t => {
  const {service, calls} = stubService(), {origin, headers} = await api(t, service);
  const invalidHeaders = [
    {...headers, Origin: 'https://evil.test'},
    {...headers, Origin: 'null'},
    {...headers, Origin: `${origin}/`},
    {...headers, Origin: origin.replace('127.0.0.1', 'localhost')},
    {...headers, Origin: undefined},
    {...headers, Host: 'evil.test'},
    {...headers, 'Sec-Fetch-Site': 'cross-site'},
    {...headers, 'X-Ft-Next-Update-Token': 'f'.repeat(64)},
    {...headers, 'X-Ft-Next-Update-Token': 'f'},
    {...headers, 'X-Ft-Next-Update-Token': undefined},
  ];
  for (const invalid of invalidHeaders) {
    const filtered = Object.fromEntries(Object.entries(invalid).filter(([, v]) => v !== undefined)) as Record<string, string>;
    const r = await rawRequest(`${origin}/api/updates/prepare`, filtered, JSON.stringify({offerId}));
    assert.equal(r.status, 403, JSON.stringify(filtered));
  }
  const invalidControl: Record<string, string>[] = [
    {}, {'Sec-Fetch-Site': 'same-site'}, {Origin: 'null'}, {Origin: 'null', 'Sec-Fetch-Site': 'same-origin'},
    {Origin: 'https://evil.test'}, {Host: 'attacker.test', 'Sec-Fetch-Site': 'same-origin'}, {'Sec-Fetch-Site': 'cross-site'},
  ];
  for (const invalid of invalidControl) {
    const r = await rawRequest(`${origin}/api/updates/control`, invalid);
    assert.equal(r.status, 403);
    assert.equal('token' in (r.json() as object), false);
  }
  const text = await fetch(`${origin}/api/updates/prepare`, {method: 'POST', headers: {...headers, 'Content-Type': 'text/plain'}, body: JSON.stringify({offerId})});
  assert.equal(text.status, 415);
  assert.deepEqual(calls, []);
});
test('authentic same-origin GET control omits Origin; exact explicit Origin also works, never cross-site or CORS', async t => {
  const {service} = stubService(), {origin, token} = await api(t, service);
  const browser = await rawRequest(`${origin}/api/updates/control`, {'Sec-Fetch-Site': 'same-origin'});
  assert.equal(browser.status, 200); assert.deepEqual(browser.json(), {token});
  const explicit = await rawRequest(`${origin}/api/updates/control`, {Origin: origin});
  assert.equal(explicit.status, 200); assert.deepEqual(explicit.json(), {token});
  const crossSite = await rawRequest(`${origin}/api/updates/control`, {Origin: origin, 'Sec-Fetch-Site': 'cross-site'});
  assert.equal(crossSite.status, 403);
});
test('a new instance rejects the previous bearer capability but still exposes public random-ID job status', async t => {
  const {service} = stubService(), before = await api(t, service), after = await api(t, service);
  assert.notEqual(before.token, after.token);
  const stale = await fetch(`${after.origin}/api/updates/prepare`, {
    method: 'POST', headers: {...after.headers, 'X-Ft-Next-Update-Token': before.token}, body: JSON.stringify({offerId}),
  });
  assert.equal(stale.status, 403);
  const status = await fetch(`${after.origin}/api/updates/jobs/${id}`);
  assert.equal(status.status, 200);
  assert.deepEqual(await status.json(), {id, targetVersion: '0.2.0', phase: 'staged'});
});
test('strict original JSON rejects duplicate keys, extra fields, arrays, paths, URLs and malformed IDs', async t => {
  const {service, calls} = stubService(), {origin, headers} = await api(t, service);
  for (const body of [
    `{"offerId":"${offerId}","offerId":"${offerId}"}`,
    `{"offerId":"${offerId}","url":"https://github.com/Eldayia/ft_next"}`,
    '{"offerId":null}', '{}', '[]', '"bad"', '{invalid', `\u00a0{"offerId":"${offerId}"}`, '{"offerId":"../../etc/passwd"}',
    '{"offerId":"https://github.com/x"}', '{"offerId":"not-an-offer"}',
  ]) {
    const r = await fetch(`${origin}/api/updates/prepare`, {method: 'POST', headers, body});
    assert.equal(r.status, 400, body);
  }
  for (const body of [`{"jobId":"${id}","jobId":"${id}"}`, '{"jobId":"../secret"}', `{"jobId":"${id}","command":"restart"}`]) {
    assert.equal((await fetch(`${origin}/api/updates/apply`, {method: 'POST', headers, body})).status, 400);
  }
  for (const badId of ['invalid', 'a'.repeat(33), 'A'.repeat(32)]) {
    assert.equal((await fetch(`${origin}/api/updates/jobs/${badId}`)).status, 400);
  }
  assert.deepEqual(calls, []);
});
test('API conflicts preserve status codes and never expose internal exception paths', async t => {
  const {service} = stubService();
  service.prepare = async () => { throw Object.assign(new Error('/private/path/token=secret'), {code: 'OFFER_EXPIRED', status: 409}); };
  service.apply = async () => { throw new Error('/private/path/token=secret'); };
  const {origin, headers} = await api(t, service);
  const conflict = await fetch(`${origin}/api/updates/prepare`, {method: 'POST', headers, body: JSON.stringify({offerId})});
  assert.equal(conflict.status, 409);
  assert.deepEqual(await conflict.json(), {error: 'OFFER_EXPIRED'});
  const failure = await fetch(`${origin}/api/updates/apply`, {method: 'POST', headers, body: JSON.stringify({jobId: id})});
  assert.equal(failure.status, 500);
  assert.deepEqual(await failure.json(), {error: 'UPDATE_FAILED'});
});

const manifest: UpdateManifest = {
  schema: 1, repository: 'Eldayia/ft_next', version: '0.2.0', tag: 'v0.2.0', commit: 'a'.repeat(40),
  minUpdaterProtocol: 1, stateCompatibility: 1, serviceFingerprint: 'c'.repeat(64),
  artifacts: [{platform: 'linux-x64', filename: 'Ft_Next-v0.2.0-linux-x64.update.gz', format: 'ftnext-gzip-v1',
    bytes: 10, sha256: 'd'.repeat(64), expandedBytes: 100, entries: 1, nodeVersion: 'v22.18.0'}],
};
function serviceFixture(options: {failDownload?: boolean; unsupported?: boolean; incompatible?: boolean;
  initialPhase?: PublicUpdateJob['phase']; protectedJob?: boolean; failMetadata?: boolean;
  onApply?: (jobId: string) => Promise<void>} = {}) {
  let clock = 100, downloads = 0, creations = options.initialPhase ? 1 : 0, applied = 0, metadataCalls = 0, support = !options.unsupported;
  let job: PublicUpdateJob = {id, phase: options.initialPhase ?? 'downloading', targetVersion: '0.2.0'};
  let releaseDownload!: () => void;
  const downloading = new Promise<void>(resolve => { releaseDownload = resolve; });
  const core: UpdateCore = {
    serviceFingerprint: async () => manifest.serviceFingerprint,
    inspectInstallation: async () => { throw new Error('unused'); },
    createUpdateJob: async () => { creations++; return {jobId: id, archivePath: '/internal/archive', stageRoot: '/internal/stage'}; },
    updateUpdateJob: async (_root, _id, patch) => { job = {...job, ...patch}; return job; },
    abandonUpdateJob: async (_root, _id, errorCode) => { job = {...job, phase: 'failed', errorCode}; },
    stageUpdateJob: async () => { job.phase = 'staged'; },
    readUpdateJob: async () => ({...job, archivePath: '/secret/file'} as PublicUpdateJob),
    readActiveUpdateJob: async () => creations && job.phase !== 'failed' ? {...job} : null,
  };
  if (options.protectedJob) core.abandonUpdateJob = async () => { throw new Error('UPDATE_ALREADY_APPLYING'); };
  const setup: Parameters<typeof createUpdateService>[0] = {
    root: '/not-used', version: '0.1.0', core, now: () => clock, enabled: () => true,
    support: async () => ({supported: support, reason: support ? undefined : 'UNSUPERVISED', platform: 'linux-x64', serviceFingerprint: manifest.serviceFingerprint}),
    notification: async () => ({latestVersion: '0.2.0', available: true, cachedUntil: clock + 1000}),
    network: {
      latest: async () => {
        metadataCalls++;
        if (options.failMetadata) throw new Error('metadata unavailable');
        return {manifest: options.incompatible ? {...manifest, serviceFingerprint: 'e'.repeat(64)} : manifest, releaseUrl: 'https://github.com/Eldayia/ft_next/releases/tag/v0.2.0'};
      },
      download: async () => { downloads++; await downloading; if (options.failDownload) throw Object.assign(new Error('/secret'), {code: 'DOWNLOAD_HASH_MISMATCH'}); },
    },
    apply: async jobId => { applied++; await options.onApply?.(jobId); },
  };
  const service = createUpdateService(setup);
  return {service, restart: () => createUpdateService(setup), releaseDownload, counts: () => ({downloads, creations, applied}),
    advance: (ms = 25 * 60 * 60 * 1000) => { clock += ms; }, metadataCalls: () => metadataCalls,
    disable: () => { support = false; }, job: () => job};
}
const tick = () => new Promise(resolve => setImmediate(resolve));
test('service binds expiring offers, deduplicates jobs, records progress and permits staged IPC apply only once', async () => {
  const f = serviceFixture();
  const info = await f.service.status();
  assert.equal(info.supported, true); assert.match(info.offerId!, /^[a-f0-9]{64}$/);
  assert.equal((await f.service.status()).offerId, info.offerId);
  const first = await f.service.prepare(info.offerId!);
  assert.equal(first, id);
  await assert.rejects(f.service.prepare(info.offerId!), /UPDATE_BUSY/);
  await assert.rejects(f.service.apply(id), /UPDATE_BUSY/);
  f.releaseDownload(); await tick();
  assert.equal((await f.service.job(id)).phase, 'staged');
  assert.equal('archivePath' in await f.service.job(id), false);
  assert.equal(await f.service.apply(id), id);
  await assert.rejects(f.service.apply(id), /UPDATE_BUSY/);
  assert.deepEqual(f.counts(), {downloads: 1, creations: 1, applied: 1});
});
test('service refuses stale/foreign offers, non-supervised installations and incompatible fingerprints', async () => {
  const stale = serviceFixture(), info = await stale.service.status();
  await assert.rejects(stale.service.prepare('f'.repeat(64)), /OFFER_EXPIRED/);
  stale.advance();
  await assert.rejects(stale.service.prepare(info.offerId!), /OFFER_EXPIRED/);
  assert.equal(stale.counts().creations, 0);
  const unsupported = serviceFixture({unsupported: true});
  assert.equal((await unsupported.service.status()).unsupportedReason, 'UNSUPERVISED');
  await assert.rejects(unsupported.service.prepare(offerId), /UNSUPPORTED_INSTALLATION/);
  await assert.rejects(unsupported.service.apply(id), /UNSUPPORTED_INSTALLATION/);
  const incompatible = await serviceFixture({incompatible: true}).service.status();
  assert.equal(incompatible.supported, false); assert.equal(incompatible.offerId, undefined);
  const changed = serviceFixture(), offer = await changed.service.status(); changed.disable();
  await assert.rejects(changed.service.prepare(offer.offerId!), /UNSUPPORTED_INSTALLATION/);
});
test('download failure is durable and terminal, and job projection cannot leak secrets', async () => {
  const f = serviceFixture({failDownload: true}), info = await f.service.status();
  await f.service.prepare(info.offerId!); f.releaseDownload(); await tick();
  assert.equal(f.job().phase, 'failed');
  assert.equal((await f.service.job(id)).errorCode, 'DOWNLOAD_HASH_MISMATCH');
  await assert.rejects(f.service.apply(id), /JOB_NOT_STAGED/);
  assert.deepEqual(publicJob({...f.job(), errorCode: '/secret/path/token'}), {id, targetVersion: '0.2.0', phase: 'failed', downloadedBytes: 0, totalBytes: 10, errorCode: 'UPDATE_PREPARATION_FAILED'});
  assert.equal((await installationSupport('/missing', {} as UpdateCore, false)).supported, false);
});
test('status reads durable job progress even with a cached offer and a new API instance can resume staged apply', async t => {
  const f = serviceFixture(), info = await f.service.status();
  assert.equal(info.activeJob, undefined);
  await f.service.prepare(info.offerId!);
  assert.equal((await f.service.status()).activeJob?.phase, 'downloading');
  f.releaseDownload(); await tick();
  assert.equal((await f.service.status()).activeJob?.phase, 'staged');
  assert.equal(f.metadataCalls(), 1);
  const resumed = f.restart(), apiInstance = await api(t, resumed);
  const status = await fetch(`${apiInstance.origin}/api/updates`);
  const data = await status.json() as {activeJob: PublicUpdateJob};
  assert.deepEqual(data.activeJob, {id, phase: 'staged', targetVersion: '0.2.0', downloadedBytes: 0, totalBytes: 10});
  assert.equal('archivePath' in data.activeJob, false);
  const apply = await fetch(`${apiInstance.origin}/api/updates/apply`, {
    method: 'POST', headers: apiInstance.headers, body: JSON.stringify({jobId: data.activeJob.id}),
  });
  assert.equal(apply.status, 202); assert.equal(f.counts().applied, 1);
});
test('a restarted instance abandons interrupted preparation via the core, never a handoff/helper-owned job', async () => {
  for (const initialPhase of ['downloading', 'verifying', 'extracting'] as const) {
    const f = serviceFixture({initialPhase});
    const status = await f.service.status();
    assert.equal(status.activeJob, undefined);
    assert.equal(f.job().phase, 'failed');
    assert.equal(f.job().errorCode, 'UPDATE_INTERRUPTED');
    await f.service.prepare(status.offerId!); f.releaseDownload(); await tick();
    assert.equal(f.counts().creations, 2);
  }
  for (const initialPhase of ['draining', 'switching', 'checking'] as const) {
    const f = serviceFixture({initialPhase});
    const status = await f.service.status();
    assert.equal(status.activeJob?.phase, initialPhase);
    await assert.rejects(f.service.prepare(status.offerId!), /UPDATE_BUSY/);
    assert.equal(f.job().phase, initialPhase);
  }
  const protectedJob = serviceFixture({initialPhase: 'extracting', protectedJob: true});
  assert.equal((await protectedJob.service.status()).activeJob?.phase, 'extracting');
  assert.equal(protectedJob.job().phase, 'extracting');
});
test('metadata errors retry after one minute while successful offers keep their 24-hour cache', async () => {
  const failed = serviceFixture({failMetadata: true});
  const initial = await failed.service.status();
  assert.equal(initial.cachedUntil, 60_100); assert.equal(failed.metadataCalls(), 1);
  failed.advance(59_000); await failed.service.status(); assert.equal(failed.metadataCalls(), 1);
  failed.advance(1001); await failed.service.status(); assert.equal(failed.metadataCalls(), 2);
  const success = serviceFixture(); await success.service.status(); success.advance(60_001);
  await success.service.status(); assert.equal(success.metadataCalls(), 1);
});
test('installation policy requires a managed non-checkout, known platform/state/protocol and the exact service fingerprint', async t => {
  const platform = `${process.platform}-${process.arch}` as 'linux-x64' | 'win32-x64' | 'darwin-arm64';
  if (!['linux-x64', 'win32-x64', 'darwin-arm64'].includes(platform)) { t.skip('automatic update platform'); return; }
  const root = await mkdtemp(path.join(os.tmpdir(), 'ft-update-policy-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const {serviceFingerprint} = manifest;
  const metadata = {installation: {schema: 1, mode: 'portable', platform, updaterProtocol: 1},
    release: {version: '0.1.0', platform, updaterProtocol: 1, stateCompatibility: 1, serviceFingerprint}};
  let inspections = 0;
  const core = {inspectInstallation: async () => { inspections++; return metadata; }, serviceFingerprint: async () => serviceFingerprint} as unknown as UpdateCore;
  assert.equal((await installationSupport(root, core, false)).supported, false);
  assert.equal(inspections, 0);
  assert.equal((await installationSupport(root, core, true)).supported, true);
  metadata.installation.mode = 'installed';
  assert.equal((await installationSupport(root, core, true)).supported, true);
  metadata.release.stateCompatibility = 2;
  assert.equal((await installationSupport(root, core, true)).reason, 'INVALID_INSTALLATION');
  metadata.release.stateCompatibility = 1;
  metadata.release.serviceFingerprint = 'e'.repeat(64);
  assert.equal((await installationSupport(root, core, true)).reason, 'SERVICE_MISMATCH');
  await mkdir(path.join(root, '.git'));
  assert.equal((await installationSupport(root, core, true)).reason, 'SOURCE_CHECKOUT');
});
test('shared Podman connection prefix is explicit on Windows and preserves persistent identifiers', () => {
  const args = ['exec', 'ft-next-db', 'pg_isready'];
  const env = {FT_NEXT_PODMAN_CONNECTION: 'podman-machine-default'};
  assert.deepEqual(podmanArgs(args, env, 'win32'), ['--connection', 'podman-machine-default', ...args]);
  assert.throws(() => podmanArgs(args, {}, 'win32'), /PODMAN_VALIDATED_CONNECTION_REQUIRED/);
  assert.throws(() => podmanArgs(args, {...env, FT_NEXT_PODMAN_CONNECTION: 'ssh://evil'}, 'win32'), /PODMAN_VALIDATED_CONNECTION_REQUIRED/);
  assert.deepEqual(podmanArgs(args, {}, 'linux'), args);
});
test('direct services preflight refuses a remote default before creating local directories or secrets', async t => {
  if (process.platform === 'win32') { t.skip('POSIX executable fixture; Windows selection is tested through the shared resolver'); return; }
  const root = await mkdtemp(path.join(os.tmpdir(), 'ft-update-services-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  await mkdir(path.join(root, 'scripts')); await mkdir(path.join(root, 'bin'));
  for (const name of ['services.ts', 'path-identity.ts', 'podman-target.mjs'])
    await copyFile(path.resolve('scripts', name), path.join(root, 'scripts', name));
  await writeFile(path.join(root, 'package.json'), '{"type":"module"}');
  await writeFile(path.join(root, 'bin', 'podman'), "#!/bin/sh\nprintf 'true\\n'\n", {mode: 0o700});
  const env: NodeJS.ProcessEnv = {...process.env, PATH: path.join(root, 'bin')};
  for (const key of ['CONTAINER_HOST', 'CONTAINER_CONNECTION', 'CONTAINER_SSHKEY', 'PODMAN_CONNECTIONS_CONF', 'CONTAINERS_CONF', 'CONTAINERS_CONF_OVERRIDE']) delete env[key];
  await assert.rejects(promisify(execFile)(process.execPath, [
    '--import', path.resolve('node_modules/tsx/dist/loader.mjs'), path.join(root, 'scripts/services.ts'),
  ], {cwd: root, env, timeout: 5000}), process.platform === 'darwin' ? /PODMAN_PROBE_INVALID/ : /PODMAN_LOCAL_ENGINE_REQUIRED/);
  await assert.rejects(stat(path.join(root, '.local')), /ENOENT/);
});
test('direct server startup never probes Podman eagerly: engine validation belongs to the lazy runner only', async () => {
  // Platform-independent (the services.ts preflight above is skipped on Windows): the
  // server entry must neither import the Podman probe nor call it before listen().
  const index = await readFile(path.resolve('src/server/index.ts'), 'utf8');
  assert.doesNotMatch(index, /podman-target\.mjs/, 'index.ts must not import the Podman probe');
  assert.doesNotMatch(index, /usesPodmanMachine\(|resolvePodmanTarget\(/, 'no eager Podman probe at startup');
  // The validation itself is not dropped: the runner performs it on the first compilation only.
  const runner = await readFile(path.resolve('src/server/runner.ts'), 'utf8');
  assert.match(runner, /probe:\(\)\s*=>\s*resolvePodmanTarget\(\)/);
  assert.match(runner, /await ensureRunner\(\)/);
});
test('the actual update router tracks its apply handler and excludes only its own accepted POST from the busy guard', async t => {
  const messages: string[] = [];
  const lifecycle = createLifecycle({runnerBusy: () => false, timedActivity: async () => false,
    send: async m => { messages.push(m.type); }, closePool: async () => {}, exit: () => {}});
  const f = serviceFixture({initialPhase: 'staged', onApply: jobId => lifecycle.apply(jobId)});
  const instance = await api(t, f.service, lifecycle.middleware);
  const result = await fetch(`${instance.origin}/api/updates/apply`, {
    method: 'POST', headers: instance.headers, body: JSON.stringify({jobId: id}),
  });
  assert.equal(result.status, 202); assert.deepEqual(messages, ['update-apply']);
});
test('all application async routes and identity middleware participate in real handler completion tracking', async () => {
  for (const file of ['src/server/routes.ts', 'src/server/auth.ts']) {
    const source = await readFile(path.resolve(file), 'utf8');
    assert.doesNotMatch(source, /\b(?:routes|auth)\.(?:get|post|put|patch|delete)\([^,\n]+,\s*async\b/, file);
  }
  assert.match(await readFile(path.resolve('src/server/auth.ts'), 'utf8'), /export const identify=trackHandler\(async/);
});
test('lifecycle fails closed for timed activity/runners and does not block mutations after a refused apply', async t => {
  let timed = true, runner = false;
  const messages: unknown[] = [];
  const lifecycle = createLifecycle({runnerBusy: () => runner, timedActivity: async () => timed,
    send: async m => { messages.push(m); }, closePool: async () => {}, exit: () => {}});
  await assert.rejects(lifecycle.apply(id), /UPDATE_BUSY/);
  assert.equal(lifecycle.busy, false);
  timed = false; runner = true;
  await assert.rejects(lifecycle.apply(id), /UPDATE_BUSY/);
  assert.equal(lifecycle.busy, false);
  runner = false;
  await lifecycle.apply(id);
  assert.equal(lifecycle.busy, true);
  assert.deepEqual(messages, [{type: 'update-apply', jobId: id}]);
  const app = express(); app.use(lifecycle.middleware); app.post('/mutate', (_req, res) => res.json({ok: true}));
  const server = app.listen(0, '127.0.0.1'); await new Promise<void>(resolve => server.once('listening', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const a = server.address(); assert.ok(a && typeof a !== 'string');
  const r = await fetch(`http://127.0.0.1:${a.port}/mutate`, {method: 'POST'});
  assert.equal(r.status, 503);
});
test('lifecycle drains accepted requests before HTTP/pool close and quiescent, never forces a timed switch', async t => {
  const events: string[] = [];
  let finish!: () => void;
  const lifecycle = createLifecycle({runnerBusy: () => false, timedActivity: async () => false,
    send: async m => { events.push(m.type); }, closePool: async () => { events.push('pool-close'); }, exit: () => { events.push('exit'); }});
  const app = express(); app.use(lifecycle.middleware);
  app.get('/accepted', trackHandler(async (_req, res) => { await new Promise<void>(resolve => { finish = resolve; }); res.json({ok: true}); }));
  const server = app.listen(0, '127.0.0.1'); await new Promise<void>(resolve => server.once('listening', resolve));
  t.after(() => { if (server.listening) { server.closeAllConnections(); server.close(); } });
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const pending = fetch(`http://127.0.0.1:${address.port}/accepted`);
  while (!finish) await tick();
  await lifecycle.apply(id);
  assert.equal(await lifecycle.drain('f'.repeat(32), server), false);
  const drain = lifecycle.drain(id, server); await tick();
  assert.deepEqual(events, ['update-apply']);
  finish(); assert.equal((await pending).status, 200);
  assert.equal(await drain, true);
  assert.deepEqual(events, ['update-apply', 'pool-close', 'quiescent', 'exit']);
  assert.equal(server.listening, false);
});
test('drain deadline abandons before quiescent, preserving the HTTP listener and accepted request', async t => {
  let runner = false;
  const messages: string[] = [];
  const lifecycle = createLifecycle({runnerBusy: () => runner, timedActivity: async () => false,
    send: async m => { messages.push(m.type); }, closePool: async () => { throw new Error('must not close'); }, exit: () => { throw new Error('must not exit'); }, deadlineMs: 10});
  const server = express().listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  await lifecycle.apply(id); runner = true;
  assert.equal(await lifecycle.drain(id, server), false);
  assert.equal(server.listening, true); assert.equal(lifecycle.busy, false);
  assert.deepEqual(messages, ['update-apply']);
});
test('supervisor abort cancels a pending drain without a later quiescent acknowledgement', async t => {
  let runner = false;
  const messages: string[] = [];
  const lifecycle = createLifecycle({runnerBusy: () => runner, timedActivity: async () => false,
    send: async m => { messages.push(m.type); }, closePool: async () => { throw new Error('must not close'); }, exit: () => { throw new Error('must not exit'); }});
  const server = express().listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  await lifecycle.apply(id); runner = true;
  const drain = lifecycle.drain(id, server); await tick();
  lifecycle.abort(id); runner = false;
  assert.equal(await drain, false);
  assert.equal(server.listening, true); assert.equal(lifecycle.busy, false);
  assert.deepEqual(messages, ['update-apply']);
});
test('drain deadline covers a stalled final activity check before any irreversible HTTP/pool close', async t => {
  let checks = 0;
  const messages: string[] = [];
  const lifecycle = createLifecycle({runnerBusy: () => false,
    timedActivity: async () => { if (++checks === 1) return false; return new Promise<boolean>(() => {}); },
    send: async m => { messages.push(m.type); }, closePool: async () => { throw new Error('must not close'); },
    exit: () => { throw new Error('must not exit'); }, deadlineMs: 15});
  const server = express().listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  await lifecycle.apply(id);
  assert.equal(await lifecycle.drain(id, server), false);
  assert.equal(server.listening, true); assert.equal(lifecycle.busy, false);
  assert.deepEqual(messages, ['update-apply']);
});
test('an uncompleted accepted request survives a refused drain, with no pool close, quiescent or process exit', async t => {
  const messages: string[] = [];
  let finish!: () => void;
  const lifecycle = createLifecycle({runnerBusy: () => false, timedActivity: async () => false,
    send: async m => { messages.push(m.type); }, closePool: async () => { throw new Error('must not close'); },
    exit: () => { throw new Error('must not exit'); }, deadlineMs: 10});
  const app = express(); app.use(lifecycle.middleware);
  app.get('/accepted', trackHandler(async (_req, res) => { await new Promise<void>(resolve => { finish = resolve; }); res.json({ok: true}); }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const pending = fetch(`http://127.0.0.1:${address.port}/accepted`);
  while (!finish) await tick();
  await lifecycle.apply(id);
  assert.equal(await lifecycle.drain(id, server), false);
  assert.equal(server.listening, true); assert.equal(lifecycle.busy, false);
  assert.deepEqual(messages, ['update-apply']);
  finish(); assert.equal((await pending).status, 200);
});
test('a disconnected client is not mistaken for completion of its accepted async mutation', async t => {
  let started = false, finish!: () => void;
  const messages: string[] = [];
  const lifecycle = createLifecycle({runnerBusy: () => false, timedActivity: async () => false,
    send: async m => { messages.push(m.type); }, closePool: async () => {}, exit: () => {}});
  const app = express(); app.use(lifecycle.middleware);
  app.post('/accepted', trackHandler(async (_req, res) => { started = true; await new Promise<void>(resolve => { finish = resolve; }); res.json({ok: true}); }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  t.after(() => { finish?.(); server.closeAllConnections(); server.close(); });
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const client = request(`http://127.0.0.1:${address.port}/accepted`, {method: 'POST'});
  client.on('error', () => {}); client.end();
  while (!started) await tick();
  client.destroy();
  await new Promise(resolve => setTimeout(resolve, 10));
  await assert.rejects(lifecycle.apply(id), /UPDATE_BUSY/);
  assert.equal(lifecycle.busy, false); assert.equal(server.listening, true);
  assert.deepEqual(messages, []);
  finish(); await tick();
  await lifecycle.apply(id);
  assert.deepEqual(messages, ['update-apply']);
});
test('irreversible HTTP/pool close rejection or stall requests bounded OLD restart, never quiescent/switch', async t => {
  for (const failure of ['pool-reject', 'pool-stall', 'http-reject', 'http-stall'] as const) {
    const events: string[] = [];
    const lifecycle = createLifecycle({runnerBusy: () => false, timedActivity: async () => false,
      send: async m => { events.push(m.type === 'update-restart-old' ? `${m.type}:${m.errorCode}` : m.type); },
      closeServer: failure === 'http-reject' ? async () => { throw new Error('close failed'); } :
        failure === 'http-stall' ? async () => new Promise<void>(() => {}) : undefined,
      closePool: async () => {
        if (failure === 'pool-reject') throw new Error('pool failed');
        if (failure === 'pool-stall') return new Promise<void>(() => {});
      }, exit: () => { events.push('exit'); }, closeDeadlineMs: 15});
    const server = express().listen(0, '127.0.0.1');
    await new Promise<void>(resolve => server.once('listening', resolve));
    t.after(() => { server.closeAllConnections(); server.close(); });
    await lifecycle.apply(id);
    assert.equal(await lifecycle.drain(id, server), false);
    assert.deepEqual(events, ['update-apply', `update-restart-old:UPDATE_CLOSE_${failure.endsWith('stall') ? 'TIMEOUT' : 'FAILED'}`, 'exit']);
    assert.equal(lifecycle.busy, true, 'no reopening a pool whose close may already have begun');
  }
});
test('supervisor abort arriving during irreversible close requests OLD restart rather than a stale quiescent', async t => {
  const events: string[] = [];
  let closing = false, finishClose!: () => void;
  const lifecycle = createLifecycle({runnerBusy: () => false, timedActivity: async () => false,
    send: async m => { events.push(m.type); },
    closePool: async () => { closing = true; await new Promise<void>(resolve => { finishClose = resolve; }); },
    exit: () => { events.push('exit'); }});
  const server = express().listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  t.after(() => { finishClose?.(); server.closeAllConnections(); server.close(); });
  await lifecycle.apply(id);
  const draining = lifecycle.drain(id, server);
  while (!closing) await tick();
  lifecycle.abort(id); finishClose();
  assert.equal(await draining, false);
  assert.deepEqual(events, ['update-apply', 'update-restart-old', 'exit']);
});
test('response finish is not a handler-completion barrier, including async finally cleanup', async t => {
  const events: string[] = [];
  let finish!: () => void, cleanup!: () => void;
  const lifecycle = createLifecycle({runnerBusy: () => false, timedActivity: async () => false,
    send: async m => { events.push(m.type); }, closePool: async () => { events.push('pool-close'); }, exit: () => { events.push('exit'); }});
  const app = express(); app.use(lifecycle.middleware);
  app.get('/accepted', trackHandler(async (_req, res) => {
    try { res.json({ok: true}); await new Promise<void>(resolve => { finish = resolve; }); }
    finally { await new Promise<void>(resolve => { cleanup = resolve; }); events.push('handler-finally'); }
  }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  t.after(() => { finish?.(); cleanup?.(); server.closeAllConnections(); server.close(); });
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  assert.equal((await fetch(`http://127.0.0.1:${address.port}/accepted`)).status, 200);
  await lifecycle.apply(id);
  const draining = lifecycle.drain(id, server); await tick();
  assert.deepEqual(events, ['update-apply']);
  finish(); while (!cleanup) await tick();
  assert.deepEqual(events, ['update-apply']);
  cleanup(); assert.equal(await draining, true);
  assert.deepEqual(events, ['update-apply', 'handler-finally', 'pool-close', 'quiescent', 'exit']);
});
test('new checked instance stays read-only through wrong commit/abort and opens only on the exact private commit', async t => {
  let writes = 0;
  const options = {runnerBusy: () => false, timedActivity: async () => false, send: async () => {},
    closePool: async () => {}, exit: () => {}, startJobId: id};
  assert.throws(() => createLifecycle({...options, startJobId: '../invalid'}), /INVALID_UPDATE_JOB_ID/);
  const lifecycle = createLifecycle(options), app = express();
  app.use(lifecycle.middleware);
  app.get('/api/health', (_req, res) => res.json({app: 'Ft_Next', status: 'ok'}));
  app.get('/api/updates/jobs/:id', (_req, res) => res.json({id, phase: 'checking'}));
  app.get('/api/state', trackHandler(async (_req, res) => { writes++; res.json({ok: true}); }));
  app.get('/api/auth/me', trackHandler(async (_req, res) => { writes++; res.json({ok: true}); }));
  app.post('/api/auth/login', trackHandler(async (_req, res) => { writes++; res.json({ok: true}); }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  assert.equal((await fetch(`${origin}/api/health`)).status, 200);
  assert.equal((await fetch(`${origin}/api/updates/jobs/${id}`)).status, 200);
  assert.equal((await fetch(`${origin}/api/state`)).status, 503);
  assert.equal((await fetch(`${origin}/api/auth/me`)).status, 503);
  assert.equal((await fetch(`${origin}/api/auth/login`, {method: 'POST'})).status, 503);
  lifecycle.commit('f'.repeat(32)); lifecycle.abort(id);
  assert.equal(lifecycle.busy, true);
  assert.equal((await fetch(`${origin}/api/auth/login`, {method: 'POST'})).status, 503);
  await assert.rejects(lifecycle.apply(id), /UPDATE_BUSY/);
  assert.equal(writes, 0);
  lifecycle.commit(id);
  assert.equal(lifecycle.busy, false);
  assert.equal((await fetch(`${origin}/api/state`)).status, 200);
  assert.equal((await fetch(`${origin}/api/auth/login`, {method: 'POST'})).status, 200);
  assert.equal(writes, 2);
  const index = await readFile(path.resolve('src/server/index.ts'), 'utf8');
  assert.match(index, /if\(!startJobId\)for\(const row/);
  assert.match(index, /m\.type==='update-commit'&&validJobId\(m\.jobId\)&&m\.jobId===startJobId/);
});
