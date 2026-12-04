import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readFile, realpath, rm, lstat, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {gunzipSync, gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {BUNDLE_MAGIC, createUpdateBundle, extractUpdateBundle, requiredApplicationFiles, type Platform} from '../scripts/update-bundle.mjs';
import {SERVICE_FILES, serviceFingerprint, createUpdateJob, readUpdateJob, stageUpdateJob, prepareUpdateHandoff,
  applyStagedUpdate, updatePaths} from '../scripts/update-core.mjs';
import {createUpdateService, declaresServiceContract, installationSupport, parseUpdateManifest,
  type PublicUpdateJob, type UpdateCore, type UpdateManifest} from '../src/server/update-service.js';
import {writeProductionFixture} from './update-fixture';

// The scheme-aware helpers are newer than the .d.mts siblings of their modules.
const bundle = await import(new URL('../scripts/update-bundle.mjs', import.meta.url).href);
const core = await import(new URL('../scripts/update-core.mjs', import.meta.url).href);
const repo = fileURLToPath(new URL('..', import.meta.url));
// Annotated: a literal union widened to string would not satisfy UpdateManifest artifacts.
const platform: Platform = process.platform === 'win32' ? 'win32-x64' : process.platform === 'darwin' ? 'darwin-arm64' : 'linux-x64';
const runtime = platform === 'win32-x64' ? 'runtime/node.exe' : 'runtime/bin/node';
// The scratch parent must be the resolved real directory: macOS exposes its
// per-user tmpdir under the /var -> /private/var link, refused by tree checks.
const temp = async () => {
  const parent = tmpdir();
  await mkdir(parent, {recursive: true});
  return mkdtemp(path.join(await realpath(parent), 'ft-next-fingerprint-scheme-'));
};
async function file(root: string, name: string, content: string) {
  await mkdir(path.dirname(path.join(root, name)), {recursive: true});
  await writeFile(path.join(root, name), content);
}

// ---------------------------------------------------------------------------
// The contract of the updater that applies the transition release (0.5.0),
// frozen here exactly as it ships: every transition payload must satisfy it.
// ---------------------------------------------------------------------------
const LEGACY_REQUIRED_FILES = [
  'package.json', 'package-lock.json', 'release.json',
  'src/server/index.ts', 'src/server/db.ts', 'src/server/auth.ts', 'src/server/backup.ts',
  'src/server/routes.ts', 'src/server/runner.ts', 'src/server/store.ts',
  'src/server/updates.ts', 'src/server/update-service.ts', 'src/server/lifecycle.ts',
  'src/core/engine.ts', 'src/core/sessions.ts', 'src/core/types.ts',
  'content/exercises.ts', 'content/advanced-exercises.ts', 'content/advanced-exercises-extended.ts',
  'content/public-exam-bank.ts', 'content/skills.ts', 'content/lessons.ts',
  'content/lesson-builders.ts', 'content/lessons-advanced.ts', 'content/lessons-exam-basics.ts',
  'content/exam-profiles.ts', 'content/exam-prep-map.ts',
  'scripts/services.ts', 'scripts/path-identity.ts', 'scripts/Containerfile.runner', 'scripts/seccomp-runner.json',
  'scripts/supervisor.mjs', 'scripts/update-core.mjs', 'scripts/update-helper.mjs',
  'scripts/update-bundle.mjs', 'scripts/podman-target.mjs',
  'node_modules/tsx/dist/loader.mjs', 'node_modules/tsx/package.json',
  'node_modules/express/package.json', 'node_modules/pg/package.json',
  'dist/index.html', 'runtime/LICENSE', 'NODE-LICENSE', 'THIRD-PARTY-LICENSES.json',
];
// Fingerprint of the five real legacy service files: the value every 0.5.0
// updater compares the transition release against. It changes if any of them does.
const LEGACY_FINGERPRINT = 'ae75f8a75c62160fc2118e7be49a4e008b7a7c39663a0e21a081edbc16310387';
const COMPILED_RUNTIME = ['dist/server/index.js', 'scripts/runtime-services.mjs', 'scripts/migrate-postgres.mjs', 'scripts/sqlite-schema.mjs'];
// What a later release declares once the legacy layout is gone.
const DECLARED_SERVICE_FILES = ['scripts/Containerfile.runner', 'scripts/migrate-postgres.mjs', 'scripts/runtime-services.mjs',
  'scripts/seccomp-runner.json', 'scripts/sqlite-schema.mjs'];

async function releaseOf(root: string) { return JSON.parse(await readFile(path.join(root, 'release.json'), 'utf8')); }
async function legacyTree(root: string, version: string, {installed = false} = {}) {
  await writeProductionFixture(root, {version, platform});
  await file(root, 'release.json', JSON.stringify({...await releaseOf(root), serviceFingerprint: await serviceFingerprint(root)}));
  if (installed) await file(root, '.local/installation.json',
    JSON.stringify({schema: 1, mode: 'installed', platform, updaterProtocol: 1}));
}
async function scheme2Tree(root: string, version: string, serviceFiles: string[] = DECLARED_SERVICE_FILES) {
  const files: Record<string, string> = Object.fromEntries((bundle.requiredApplicationFiles(platform, 2) as string[])
    .filter(name => name !== runtime && !serviceFiles.includes(name)).map(name => [name, `// ${version} ${name}\n`]));
  for (const name of serviceFiles) files[name] = `// ${version} ${name}\n`;
  files['package.json'] = JSON.stringify({name: 'ft_next', version, type: 'module'});
  files['package-lock.json'] = '{"lockfileVersion":3}';
  files['dist/index.html'] = '<!doctype html><html><head><script type="module" src="/assets/app.js"></script></head><body><div id="root"></div></body></html>';
  files['dist/assets/app.js'] = '// compiled UI entry\n';
  const release: Record<string, unknown> = {name: 'Ft_Next', version, platform, node: 'v26.14.0', updaterProtocol: 1,
    stateCompatibility: 1, fingerprintScheme: 2, serviceFiles, serviceFingerprint: '0'.repeat(64)};
  for (const [name, content] of Object.entries(files)) await file(root, name, content);
  await file(root, 'release.json', JSON.stringify(release));
  const serviceFingerprint = await core.declaredServiceFingerprint(root, release);
  await file(root, 'release.json', JSON.stringify({...release, serviceFingerprint}));
  await file(root, runtime, `// ${version} node\n`);
  return {...release, serviceFingerprint};
}
async function transition(t: {after: (fn: () => Promise<void>) => void}, fromVersion: string, toVersion: string, target: 'legacy' | 'scheme2') {
  const directory = await temp();
  t.after(() => rm(directory, {recursive: true, force: true}));
  const root = path.join(directory, 'installed'), next = path.join(directory, 'next');
  await legacyTree(root, fromVersion, {installed: true});
  if (target === 'legacy') await legacyTree(next, toVersion); else await scheme2Tree(next, toVersion);
  const job = await createUpdateJob({installRoot: root, version: toVersion, platform});
  return {directory, root, next, ...job};
}
async function bundleHeader(archive: string) {
  const raw = gunzipSync(await readFile(archive)), start = BUNDLE_MAGIC.length, size = raw.readUInt32BE(start);
  return JSON.parse(raw.subarray(start + 4, start + 4 + size).toString('utf8'));
}
// Re-serialize a bundle after mutating its header or files (entry hashes recomputed).
async function reforge(archive: string, change: {files?: (files: Map<string, Buffer>) => void; header?: (header: Record<string, any>) => void}) {
  const raw = gunzipSync(await readFile(archive)), start = BUNDLE_MAGIC.length, size = raw.readUInt32BE(start);
  const header = JSON.parse(raw.subarray(start + 4, start + 4 + size).toString('utf8'));
  const files = new Map<string, Buffer>(), modes = new Map(header.files.map((entry: any) => [entry.path, entry.executable]));
  let offset = start + 4 + size;
  for (const entry of header.files) { files.set(entry.path, raw.subarray(offset, offset + entry.bytes)); offset += entry.bytes; }
  change.files?.(files);
  change.header?.(header);
  const ordered = [...files].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  header.files = ordered.map(([name, bytes]) => ({path: name, bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'), executable: modes.get(name) ?? false}));
  const json = Buffer.from(JSON.stringify(header)), length = Buffer.alloc(4);
  length.writeUInt32BE(json.length);
  await writeFile(archive, gzipSync(Buffer.concat([BUNDLE_MAGIC, length, json, ...ordered.map(([, bytes]) => bytes)])));
}
function withRelease(files: Map<string, Buffer>, change: (release: Record<string, any>) => void) {
  const release = JSON.parse(files.get('release.json')!.toString('utf8'));
  change(release);
  files.set('release.json', Buffer.from(JSON.stringify(release)));
}

// ---------------------------------------------------------------------------
// old -> T
// ---------------------------------------------------------------------------
test('contrat legacy intact : cinq fichiers de service, empreinte historique, liste requise uniquement étendue', async () => {
  assert.deepEqual(SERVICE_FILES, ['scripts/services.ts', 'scripts/path-identity.ts', 'scripts/Containerfile.runner',
    'scripts/seccomp-runner.json', 'src/server/db.ts']);
  // The real service files must stay byte-identical to what the old updater pins.
  assert.equal(await serviceFingerprint(repo), LEGACY_FINGERPRINT);
  for (const p of ['linux-x64', 'win32-x64', 'darwin-arm64'] as const) {
    const required = requiredApplicationFiles(p);
    assert.deepEqual(required.slice(0, LEGACY_REQUIRED_FILES.length), LEGACY_REQUIRED_FILES, `${p}: legacy list and order`);
    assert.deepEqual(required.slice(LEGACY_REQUIRED_FILES.length),
      [...COMPILED_RUNTIME, p === 'win32-x64' ? 'runtime/node.exe' : 'runtime/bin/node'], `${p}: only the compiled runtime was added`);
  }
  // Scheme 2 keeps the updater kernel, the compiled runtime and the runner assets.
  const compiled = bundle.requiredApplicationFiles(platform, 2) as string[];
  for (const name of ['package.json', 'package-lock.json', 'release.json', 'dist/index.html', 'scripts/Containerfile.runner',
    'scripts/seccomp-runner.json', 'scripts/supervisor.mjs', 'scripts/update-core.mjs', 'scripts/update-helper.mjs',
    'scripts/update-bundle.mjs', 'scripts/podman-target.mjs', 'runtime/LICENSE', 'NODE-LICENSE', 'THIRD-PARTY-LICENSES.json',
    ...COMPILED_RUNTIME, runtime])
    assert.ok(compiled.includes(name), name);
  assert.ok(!compiled.some(name => name.startsWith('src/') || name.startsWith('content/') || name.startsWith('node_modules/') ||
    ['scripts/services.ts', 'scripts/path-identity.ts'].includes(name)), 'no legacy source, loader or driver is required');
  for (const bad of [0, 3, '2', null]) assert.throws(() => bundle.requiredApplicationFiles(platform, bad), /INCOMPATIBLE_RELEASE/);
  // Legacy metadata never declares a scheme or a list; scheme 2 must declare both.
  assert.equal(bundle.releaseFingerprintScheme({}), 1);
  assert.equal(bundle.releaseFingerprintScheme({fingerprintScheme: 1}), 1);
  assert.equal(bundle.releaseFingerprintScheme({fingerprintScheme: 2, serviceFiles: DECLARED_SERVICE_FILES}), 2);
  for (const bad of [{fingerprintScheme: 0}, {fingerprintScheme: 3}, {fingerprintScheme: '2'}, {fingerprintScheme: null},
    {fingerprintScheme: 2}, {serviceFiles: DECLARED_SERVICE_FILES}, {fingerprintScheme: 1, serviceFiles: DECLARED_SERVICE_FILES}])
    assert.throws(() => bundle.releaseFingerprintScheme(bad), /INCOMPATIBLE_RELEASE/, JSON.stringify(bad));
  for (const bad of [undefined, null, {}, 'x', [], ['scripts/a.mjs', 'scripts/a.mjs'], ['scripts/b.mjs', 'scripts/a.mjs']])
    assert.throws(() => bundle.declaredServiceFiles({serviceFiles: bad}), /INVALID_SERVICE_FILES/, JSON.stringify(bad));
  for (const bad of [['../escape'], ['bootstrap.mjs'], ['.local/db.json'], ['scripts\\x'], [42]])
    assert.throws(() => bundle.declaredServiceFiles({serviceFiles: bad}), /UNSAFE_BUNDLE_PATH|UNMANAGED_BUNDLE_PATH/, JSON.stringify(bad));
  assert.deepEqual(bundle.declaredServiceFiles({serviceFiles: DECLARED_SERVICE_FILES}), DECLARED_SERVICE_FILES);
});

test('old -> T : la release de transition satisfait exactement l’ancien updater, puis le nouveau applique le chemin complet', async t => {
  const f = await transition(t, '0.5.0', '0.6.0', 'legacy');
  await createUpdateBundle({sourceRoot: f.next, destination: f.archivePath, version: '0.6.0', platform});
  // Old updater: exact historical header, every legacy entry present and non-empty.
  const header = await bundleHeader(f.archivePath);
  assert.deepEqual(Object.keys(header), ['schema', 'version', 'platform', 'files']);
  const indexed = new Map<string, number>(header.files.map((entry: any) => [entry.path, entry.bytes]));
  for (const name of [...LEGACY_REQUIRED_FILES, runtime, ...COMPILED_RUNTIME]) assert.ok(indexed.get(name)! > 0, name);
  // Old updater: legacy release.json (no scheme field) carrying the legacy fingerprint.
  const release = await releaseOf(f.next);
  assert.deepEqual(Object.keys(release).sort(), ['name', 'version', 'platform', 'node', 'updaterProtocol', 'stateCompatibility', 'serviceFingerprint'].sort());
  assert.equal(release.updaterProtocol, 1);
  assert.equal(release.stateCompatibility, 1);
  assert.equal(release.serviceFingerprint, await serviceFingerprint(f.next));
  assert.equal(release.serviceFingerprint, await serviceFingerprint(f.root), 'same service contract as the 0.5.0 installation');
  // New updater: the complete old -> T path, with the compiled runtime landing in place.
  await stageUpdateJob({installRoot: f.root, jobId: f.jobId});
  assert.equal((await readUpdateJob(f.root, f.jobId)).phase, 'staged');
  await prepareUpdateHandoff(f.root, f.jobId);
  const result = await applyStagedUpdate({installRoot: f.root, jobId: f.jobId, startAndCheck: async () => ({healthy: true})});
  assert.equal(result.phase, 'committed');
  assert.equal(await readFile(path.join(f.root, 'package.json'), 'utf8'), await readFile(path.join(f.next, 'package.json'), 'utf8'));
  assert.equal(await readFile(path.join(f.root, 'dist/server/index.js'), 'utf8'), '// fixture:dist/server/index.js\n');
  assert.equal(await serviceFingerprint(f.root), await serviceFingerprint(f.next));
  await assert.rejects(lstat(updatePaths(f.root, f.jobId).recovery), {code: 'ENOENT'});
});

test('T -> schéma 2 : la cible sans fichiers legacy est déclarée, validée et appliquée par cet updater', async t => {
  const f = await transition(t, '0.6.0', '0.7.0', 'scheme2');
  for (const name of ['src/server/index.ts', 'src/server/db.ts', 'content/exercises.ts', 'node_modules/tsx/dist/loader.mjs',
    'node_modules/pg/package.json', 'scripts/services.ts', 'scripts/path-identity.ts'])
    await assert.rejects(lstat(path.join(f.next, ...name.split('/'))), {code: 'ENOENT'}, `${name} must be droppable`);
  await createUpdateBundle({sourceRoot: f.next, destination: f.archivePath, version: '0.7.0', platform});
  assert.equal((await bundleHeader(f.archivePath)).fingerprintScheme, 2);
  // The generic extractor accepts the declared layout on its own too.
  const stage = path.join(f.directory, 'standalone stage');
  const extracted = await extractUpdateBundle({archive: f.archivePath, stageRoot: stage, expected: {version: '0.7.0', platform}});
  assert.ok(extracted.entries > 0);
  await stageUpdateJob({installRoot: f.root, jobId: f.jobId});
  assert.equal((await readUpdateJob(f.root, f.jobId)).phase, 'staged');
  await prepareUpdateHandoff(f.root, f.jobId);
  const result = await applyStagedUpdate({installRoot: f.root, jobId: f.jobId, startAndCheck: async () => ({healthy: true})});
  assert.equal(result.phase, 'committed');
  await assert.rejects(lstat(path.join(f.root, 'src/server/index.ts')), {code: 'ENOENT'});
  await assert.rejects(lstat(path.join(f.root, 'node_modules/tsx')), {code: 'ENOENT'});
  assert.equal(await readFile(path.join(f.root, 'dist/server/index.js'), 'utf8'), '// 0.7.0 dist/server/index.js\n');
  assert.equal(await readFile(path.join(f.root, 'scripts/sqlite-schema.mjs'), 'utf8'), '// 0.7.0 scripts/sqlite-schema.mjs\n');
  const installed = await releaseOf(f.root);
  assert.equal(installed.fingerprintScheme, 2);
  assert.equal(await core.declaredServiceFingerprint(f.root, installed), installed.serviceFingerprint);
  // The legacy fingerprint no longer computes: the legacy layout is gone for good.
  await assert.rejects(serviceFingerprint(f.root));
});

test('schéma 2 : toute déclaration malformée ou incohérente est refusée avant application, sans toucher à l’installation', async t => {
  const cases: Array<[string, Parameters<typeof reforge>[1], RegExp]> = [
    ['fingerprintScheme 3', {files: files => withRelease(files, release => { release.fingerprintScheme = 3; })}, /INCOMPATIBLE_RELEASE/],
    ['fingerprintScheme "2"', {files: files => withRelease(files, release => { release.fingerprintScheme = '2'; })}, /INCOMPATIBLE_RELEASE/],
    ['schéma 1 avec serviceFiles', {files: files => withRelease(files, release => { release.fingerprintScheme = 1; })}, /INCOMPATIBLE_RELEASE/],
    ['schéma 2 sans serviceFiles', {files: files => withRelease(files, release => { delete release.serviceFiles; })}, /INCOMPATIBLE_RELEASE/],
    ['serviceFiles non triées', {files: files => withRelease(files, release => { release.serviceFiles = [...release.serviceFiles].reverse(); })}, /INVALID_SERVICE_FILES/],
    ['serviceFiles en double', {files: files => withRelease(files, release => { release.serviceFiles = [...release.serviceFiles, release.serviceFiles[0]].sort(); })}, /INVALID_SERVICE_FILES/],
    ['serviceFiles hors paquet', {files: files => withRelease(files, release => { release.serviceFiles = ['../escape', ...release.serviceFiles]; })}, /UNSAFE_BUNDLE_PATH/],
    ['serviceFiles non géré', {files: files => withRelease(files, release => { release.serviceFiles = ['bootstrap.mjs', ...release.serviceFiles]; })}, /UNMANAGED_BUNDLE_PATH/],
    ['fichier de service déclaré absent', {files: files => withRelease(files, release => { release.serviceFiles = [...release.serviceFiles, 'scripts/absent.mjs'].sort(); })}, /INCOMPLETE_UPDATE:scripts\/absent\.mjs/],
    ['fichier de service vide', {files: files => { withRelease(files, release => { release.serviceFiles = [...release.serviceFiles, 'scripts/empty.mjs'].sort(); }); files.set('scripts/empty.mjs', Buffer.alloc(0)); }}, /INVALID_APPLICATION_FILE:scripts\/empty\.mjs/],
    ['empreinte falsifiée', {files: files => withRelease(files, release => { release.serviceFingerprint = 'f'.repeat(64); })}, /SERVICE_FINGERPRINT_MISMATCH/],
    ['contenu de service modifié', {files: files => { files.set('scripts/sqlite-schema.mjs', Buffer.from('// tampered\n')); }}, /SERVICE_FINGERPRINT_MISMATCH/],
    ['en-tête legacy pour un schéma 2', {header: header => { delete header.fingerprintScheme; }}, /INCOMPLETE_UPDATE/],
    ['en-tête schéma 2 pour un schéma 1', {files: files => withRelease(files, release => { release.fingerprintScheme = 1; delete release.serviceFiles; })}, /APPLICATION_IDENTITY_MISMATCH/],
  ];
  for (const [label, change, expected] of cases) await t.test(label, async t => {
    const f = await transition(t, '0.6.0', '0.7.0', 'scheme2');
    await createUpdateBundle({sourceRoot: f.next, destination: f.archivePath, version: '0.7.0', platform});
    await reforge(f.archivePath, change);
    await assert.rejects(stageUpdateJob({installRoot: f.root, jobId: f.jobId}), expected);
    const job = await readUpdateJob(f.root, f.jobId);
    assert.equal(job.phase, 'failed');
    assert.equal(job.errorCode, 'STAGING_FAILED');
    assert.equal(JSON.parse(await readFile(path.join(f.root, 'package.json'), 'utf8')).version, '0.6.0');
    await assert.rejects(lstat(updatePaths(f.root, f.jobId).stageRoot), {code: 'ENOENT'});
    // The installed T root legitimately ships the compiled runtime: it must stay T's.
    assert.equal(await readFile(path.join(f.root, 'dist/server/index.js'), 'utf8'), '// fixture:dist/server/index.js\n');
    assert.equal((await releaseOf(f.root)).version, '0.6.0');
  });
});

test('pas de retour au schéma 1 ; schéma 1 -> 1 exige le même contrat de service', async t => {
  // 2 -> 1 is not an update path.
  const back = await temp();
  t.after(() => rm(back, {recursive: true, force: true}));
  const installed = path.join(back, 'installed'), legacyTarget = path.join(back, 'legacy');
  await scheme2Tree(installed, '0.7.0');
  await file(installed, '.local/installation.json', JSON.stringify({schema: 1, mode: 'installed', platform, updaterProtocol: 1}));
  await legacyTree(legacyTarget, '0.8.0');
  const downgrade = await createUpdateJob({installRoot: installed, version: '0.8.0', platform});
  await createUpdateBundle({sourceRoot: legacyTarget, destination: downgrade.archivePath, version: '0.8.0', platform});
  await assert.rejects(stageUpdateJob({installRoot: installed, jobId: downgrade.jobId}), /INCOMPATIBLE_UPDATE/);
  // 1 -> 1 keeps the byte-exact legacy contract: a changed service file is refused
  // even when the target release.json recomputes its own fingerprint.
  const changed = await transition(t, '0.6.0', '0.6.1', 'legacy');
  await file(changed.next, SERVICE_FILES[0], '// changed service\n');
  await file(changed.next, 'release.json', JSON.stringify({...await releaseOf(changed.next), serviceFingerprint: await serviceFingerprint(changed.next)}));
  await createUpdateBundle({sourceRoot: changed.next, destination: changed.archivePath, version: '0.6.1', platform});
  await assert.rejects(stageUpdateJob({installRoot: changed.root, jobId: changed.jobId}), /INCOMPATIBLE_UPDATE/);
});

test('empreinte déclarée : insensible au CRLF, sensible au contenu et à la liste, refusée si un fichier manque', async t => {
  const directory = await temp();
  t.after(() => rm(directory, {recursive: true, force: true}));
  const release = await scheme2Tree(directory, '0.7.0');
  const fingerprint = await core.declaredServiceFingerprint(directory, release);
  assert.equal(fingerprint, release.serviceFingerprint);
  assert.match(fingerprint, /^[a-f0-9]{64}$/);
  assert.notEqual(fingerprint, await core.declaredServiceFingerprint(directory,
    {...release, serviceFiles: DECLARED_SERVICE_FILES.slice(1)}), 'the list is part of the fingerprint');
  const lf = await readFile(path.join(directory, 'scripts/runtime-services.mjs'), 'utf8');
  await file(directory, 'scripts/runtime-services.mjs', lf.replace(/\n/g, '\r\n'));
  assert.equal(await core.declaredServiceFingerprint(directory, release), fingerprint);
  await file(directory, 'scripts/runtime-services.mjs', `${lf}// edited\n`);
  assert.notEqual(await core.declaredServiceFingerprint(directory, release), fingerprint);
  await rm(path.join(directory, 'scripts/runtime-services.mjs'));
  await assert.rejects(core.declaredServiceFingerprint(directory, release), {code: 'ENOENT'});
});

// ---------------------------------------------------------------------------
// Server side: the update manifest of a future scheme 2 release must be offered
// by this (transition) release, while legacy manifests keep their exact behavior.
// ---------------------------------------------------------------------------
function manifestFixture(version: string, scheme: 'legacy' | 'scheme2', serviceFingerprint = 'b'.repeat(64)): UpdateManifest {
  const base = {schema: 1 as const, repository: 'Eldayia/ft_next' as const, version, tag: `v${version}`, commit: 'a'.repeat(40),
    minUpdaterProtocol: 1 as const, stateCompatibility: 1 as const, serviceFingerprint,
    artifacts: [{platform, filename: `Ft_Next-v${version}-${platform}.update.gz`, format: 'ftnext-gzip-v1' as const,
      bytes: 10, sha256: 'd'.repeat(64), expandedBytes: 100, entries: 1, nodeVersion: 'v26.14.0'}]};
  return scheme === 'scheme2' ? {...base, fingerprintScheme: 2, serviceFiles: DECLARED_SERVICE_FILES} : base;
}
async function serviceFixture(manifest: UpdateManifest, installed: string) {
  let clock = 100, creations = 0, downloads = 0;
  const id = 'c'.repeat(32);
  let job: PublicUpdateJob = {id, targetVersion: manifest.version, phase: 'downloading'};
  let releaseDownload!: () => void;
  const downloading = new Promise<void>(resolve => { releaseDownload = resolve; });
  const core: UpdateCore = {
    serviceFingerprint: async () => installed,
    inspectInstallation: async () => { throw new Error('unused'); },
    createUpdateJob: async () => { creations++; return {jobId: id, archivePath: '/internal/archive', stageRoot: '/internal/stage'}; },
    updateUpdateJob: async (_root, _id, patch) => { job = {...job, ...patch}; return job; },
    abandonUpdateJob: async () => { job = {...job, phase: 'failed'}; },
    stageUpdateJob: async () => { job.phase = 'staged'; },
    readUpdateJob: async () => ({...job}),
    readActiveUpdateJob: async () => creations && job.phase !== 'failed' ? {...job} : null,
  };
  const service = createUpdateService({root: '/not-used', version: '0.6.0', core, now: () => clock, enabled: () => true,
    support: async () => ({supported: true, platform, serviceFingerprint: installed}),
    notification: async () => ({latestVersion: manifest.version, available: true, cachedUntil: clock + 1000}),
    network: {latest: async () => ({manifest, releaseUrl: 'https://github.com/Eldayia/ft_next/releases/tag/v0.7.0'}),
      download: async () => { downloads++; await downloading; }},
    apply: async () => {},
  });
  return {service, counts: () => ({creations, downloads}), advance: () => { clock += 25 * 60 * 60 * 1000; },
    releaseDownload, job: () => job};
}
const tick = () => new Promise(resolve => setImmediate(resolve));

test('manifeste : forme legacy exacte ou schéma 2 déclaré ; toute autre combinaison ou champ inconnu est refusée', () => {
  const legacy = manifestFixture('0.7.0', 'legacy'), scheme2 = manifestFixture('0.7.0', 'scheme2', 'e'.repeat(64));
  assert.deepEqual(parseUpdateManifest(legacy), legacy);
  assert.deepEqual(parseUpdateManifest(scheme2), scheme2);
  for (const bad of [
    {...scheme2, fingerprintScheme: 1}, {...scheme2, fingerprintScheme: 3}, {...scheme2, fingerprintScheme: '2'},
    {...scheme2, serviceFiles: undefined}, {...scheme2, serviceFiles: []},
    {...legacy, serviceFiles: DECLARED_SERVICE_FILES}, {...legacy, fingerprintScheme: 2}, {...legacy, fingerprintScheme: 1},
    {...scheme2, serviceFiles: [...DECLARED_SERVICE_FILES].reverse()},
    {...scheme2, serviceFiles: [...DECLARED_SERVICE_FILES, DECLARED_SERVICE_FILES[0]].sort()},
    {...scheme2, serviceFiles: ['../escape', ...DECLARED_SERVICE_FILES]},
    {...scheme2, serviceFiles: ['bootstrap.mjs', ...DECLARED_SERVICE_FILES]},
    {...scheme2, serviceFiles: 'scripts'}, {...scheme2, serviceFingerprint: 'not-a-hash'},
    {...scheme2, minUpdaterProtocol: 2}, {...legacy, minUpdaterProtocol: 2},
    {...legacy, url: 'https://evil/'}, {...scheme2, extra: true}, {...legacy, artifacts: []},
  ]) assert.throws(() => parseUpdateManifest(bad), /INVALID_MANIFEST/, JSON.stringify(bad).slice(0, 120));
  assert.equal(declaresServiceContract(scheme2, 'a'.repeat(64)), true, 'a scheme 2 manifest declares its own contract');
  assert.equal(declaresServiceContract(legacy, 'b'.repeat(64)), true);
  assert.equal(declaresServiceContract(legacy, 'a'.repeat(64)), false, 'a legacy manifest must match the installed fingerprint');
});

test('offre : un manifeste schéma 2 est proposé et préparé malgré une empreinte différente ; le manifeste legacy garde exactement son comportement', async () => {
  const installed = 'a'.repeat(64);
  // Scheme 2: the fingerprint differs from the installed legacy one; the updater
  // verifies the declared list against the staged files, so the offer proceeds.
  const scheme2 = await serviceFixture(manifestFixture('0.7.0', 'scheme2', 'e'.repeat(64)), installed);
  const offered = await scheme2.service.status();
  assert.equal(offered.supported, true);
  assert.equal(offered.unsupportedReason, undefined);
  assert.match(offered.offerId!, /^[a-f0-9]{64}$/);
  // Consent still binds to this exact offer.
  await assert.rejects(scheme2.service.prepare('f'.repeat(64)), /OFFER_EXPIRED/);
  assert.deepEqual(scheme2.counts(), {creations: 0, downloads: 0});
  assert.equal(await scheme2.service.prepare(offered.offerId!), 'c'.repeat(32));
  await assert.rejects(scheme2.service.prepare(offered.offerId!), /UPDATE_BUSY/);
  scheme2.releaseDownload(); await tick();
  assert.deepEqual(scheme2.counts(), {creations: 1, downloads: 1});
  assert.equal(scheme2.job().phase, 'staged');
  // Legacy manifest with the installed fingerprint: offered, as before.
  const matching = await serviceFixture(manifestFixture('0.7.0', 'legacy', installed), installed);
  const info = await matching.service.status();
  assert.equal(info.supported, true);
  assert.match(info.offerId!, /^[a-f0-9]{64}$/);
  assert.equal(await matching.service.prepare(info.offerId!), 'c'.repeat(32));
  matching.releaseDownload(); await tick();
  // Legacy manifest with another fingerprint: refused, with the historical reason.
  const incompatible = await serviceFixture(manifestFixture('0.7.0', 'legacy', 'e'.repeat(64)), installed);
  const refused = await incompatible.service.status();
  assert.equal(refused.supported, false);
  assert.equal(refused.unsupportedReason, 'SERVICE_MISMATCH');
  assert.equal(refused.offerId, undefined);
  await assert.rejects(incompatible.service.prepare('f'.repeat(64)), /OFFER_EXPIRED/);
  assert.deepEqual(incompatible.counts(), {creations: 0, downloads: 0});
});

test('support d’installation : le schéma installé décide comment son empreinte est recalculée ; legacy inchangé', async () => {
  const root = '/not-used';
  const installed = {schema: 1 as const, mode: 'installed' as const, platform, updaterProtocol: 1 as const};
  const legacyRelease = {version: '0.6.0', platform, updaterProtocol: 1 as const, stateCompatibility: 1 as const,
    serviceFingerprint: 'a'.repeat(64), fingerprintScheme: 1 as const};
  const declaredRelease = {...legacyRelease, version: '0.7.0', fingerprintScheme: 2 as const};
  // Legacy: only serviceFingerprint is consulted, exactly as before.
  const legacyCore = {serviceFingerprint: async () => 'a'.repeat(64),
    inspectInstallation: async () => ({installation: installed, release: legacyRelease})} as unknown as UpdateCore;
  assert.deepEqual(await installationSupport(root, legacyCore, true), {supported: true, platform, serviceFingerprint: 'a'.repeat(64)});
  // Scheme 2 installation: the declared fingerprint is recomputed; without the capability it fails closed.
  let declared = 'a'.repeat(64);
  const declaredCore = {...legacyCore, serviceFingerprint: async () => { throw new Error('legacy files are gone'); },
    inspectInstallation: async () => ({installation: installed, release: declaredRelease}),
    declaredServiceFingerprint: async () => declared} as unknown as UpdateCore;
  assert.deepEqual(await installationSupport(root, declaredCore, true), {supported: true, platform, serviceFingerprint: 'a'.repeat(64)});
  declared = 'f'.repeat(64);
  assert.equal((await installationSupport(root, declaredCore, true)).reason, 'SERVICE_MISMATCH');
  const stranded = {...legacyCore, inspectInstallation: async () => ({installation: installed, release: declaredRelease})} as unknown as UpdateCore;
  assert.equal((await installationSupport(root, stranded, true)).reason, 'INVALID_INSTALLATION');
  // The legacy comparison itself is untouched: a tampered legacy installation is still a mismatch.
  const tampered = {...legacyCore, serviceFingerprint: async () => 'f'.repeat(64)} as UpdateCore;
  assert.equal((await installationSupport(root, tampered, true)).reason, 'SERVICE_MISMATCH');
});
