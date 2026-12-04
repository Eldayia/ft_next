import {createHash, randomBytes} from 'node:crypto';
import {copyFile, lstat, mkdir, open, readFile, rename, rm, chmod} from 'node:fs/promises';
import {createReadStream, openSync, closeSync} from 'node:fs';
import {spawn} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {MANAGED_PATHS, assertCompleteUpdateTree, assertDirectoryTree, assertPlatform, assertVersion, declaredServiceFiles,
  extractUpdateBundle, releaseFingerprintScheme} from './update-bundle.mjs';

// Fingerprint scheme 1 (legacy): the file list is implicit and shared by every
// updater up to the transition release. Never rename, extend or edit these.
export const SERVICE_FILES = Object.freeze([
  'scripts/services.ts', 'scripts/path-identity.ts', 'scripts/Containerfile.runner',
  'scripts/seccomp-runner.json', 'src/server/db.ts',
]);
export const UPDATE_PHASES = Object.freeze([
  'downloading', 'verifying', 'extracting', 'staged', 'draining', 'switching',
  'checking', 'committed', 'rolled-back', 'failed',
]);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ID = /^[a-f0-9]{32}$/;
const HASH = /^[a-f0-9]{64}$/;
const ERROR = /^[A-Z][A-Z0-9_]{0,79}$/;
export function assertJobId(id) { if (typeof id !== 'string' || !ID.test(id)) throw new Error('INVALID_JOB_ID'); }
export function updatePaths(installRoot, jobId) {
  assertJobId(jobId);
  const root = path.resolve(installRoot), local = path.join(root, '.local'), updates = path.join(local, 'updates');
  const directory = path.join(updates, jobId);
  return {root, local, updates, directory, archivePath: path.join(directory, 'archive.update.gz'),
    stageRoot: path.join(directory, 'stage'), backupRoot: path.join(directory, 'backup'),
    journal: path.join(directory, 'job.json'), active: path.join(updates, 'active.json'),
    recovery: path.join(updates, 'recovery.json'), helperRoot: path.join(directory, 'helper'),
    rescueNode: path.join(local, 'updater-runtime', process.platform === 'win32' ? 'node.exe' : 'node')};
}
async function exists(file) {
  try { await lstat(file); return true; } catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}
async function regular(file) {
  const stat = await lstat(file);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('UNSAFE_FILE');
  return stat;
}
async function readJSON(file) {
  if ((await regular(file)).size > 256 * 1024) throw new Error('METADATA_TOO_LARGE');
  return JSON.parse(await readFile(file, 'utf8'));
}
// Windows can refuse a rename for an instant (EPERM/EBUSY/EACCES) while another
// process holds the source or destination without FILE_SHARE_DELETE: an antivirus
// scanning the freshly written temporary file, a concurrent reader of the journal.
// Retry within a bounded budget (30 attempts, at most 2.9 s of waiting), then
// surface the last error so the caller's own cleanup still runs. Other codes
// never retry.
export async function renameWithRetry(renameFile, source, destination, {attempts = 30, delayMs = 100, sleep = delay} = {}) {
  let last;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    if (attempt > 1) await sleep(delayMs);
    try { return await renameFile(source, destination); }
    catch (error) {
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(error?.code)) throw error;
      last = error;
    }
  }
  throw last ?? new Error('INVALID_RETRY_POLICY');
}
export async function atomicJSON(file, value) {
  await assertDirectoryTree(path.dirname(file));
  if (await exists(file)) await regular(file);
  const temporary = `${file}.${randomBytes(8).toString('hex')}.tmp`;
  const handle = await open(temporary, 'wx', 0o600);
  try { await handle.writeFile(JSON.stringify(value) + '\n'); await handle.sync(); }
  finally { await handle.close(); }
  try { await renameWithRetry(rename, temporary, file); }
  catch (error) { await rm(temporary, {force: true}); throw error; }
  // Flush directory entries where supported. Windows does not permit opening directories this way.
  if (process.platform !== 'win32') {
    const directory = await open(path.dirname(file), 'r');
    try { await directory.sync(); } finally { await directory.close(); }
  }
}
export async function acquireInstallationProcessLock(installRoot, kind) {
  if (!['supervisor', 'updater'].includes(kind)) throw new Error('INVALID_LOCK_KIND');
  await localDirectories(path.resolve(installRoot));
  const directory = path.join(installRoot, '.local', `${kind}.lock`);
  const token = randomBytes(24).toString('hex');
  try { await mkdir(directory, {mode: 0o700}); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    // Serialize stale-owner reclamation. A leftover .reclaim fails closed; it is
    // never safe to delete an unknown new owner's directory based on an old read.
    const reclaimPath = path.join(installRoot, '.local', `${kind}.reclaim`);
    let reclaim;
    try { reclaim = await open(reclaimPath, 'wx', 0o600); }
    catch (claimError) { if (claimError.code === 'EEXIST') throw new Error('INSTALLATION_BUSY'); throw claimError; }
    try {
      await assertDirectoryTree(directory);
      const owner = await readJSON(path.join(directory, 'owner.json'));
      if (!Number.isSafeInteger(owner.pid) || owner.pid <= 0 || typeof owner.token !== 'string') throw new Error('INSTALLATION_BUSY');
      try { process.kill(owner.pid, 0); throw new Error('INSTALLATION_BUSY'); }
      catch (probe) { if (probe.code !== 'ESRCH') throw new Error('INSTALLATION_BUSY'); }
      await rm(directory, {recursive: true});
      await mkdir(directory, {mode: 0o700});
    } finally { await reclaim.close(); await rm(reclaimPath, {force: true}); }
  }
  await atomicJSON(path.join(directory, 'owner.json'), {pid: process.pid, token});
  return async () => {
    const owner = await readJSON(path.join(directory, 'owner.json'));
    if (owner.pid !== process.pid || owner.token !== token) throw new Error('LOCK_OWNERSHIP_LOST');
    await rm(directory, {recursive: true});
  };
}
export async function acquireHelperLock(installRoot) { return acquireInstallationProcessLock(installRoot, 'updater'); }
async function assertNoLiveSupervisor(root) {
  return assertNoLiveProcessLock(root, 'supervisor');
}
async function assertNoLiveProcessLock(root, kind) {
  const directory = path.join(root, '.local', `${kind}.lock`);
  if (!await exists(directory)) return;
  await assertDirectoryTree(directory);
  const owner = await readJSON(path.join(directory, 'owner.json'));
  if (!Number.isSafeInteger(owner.pid) || owner.pid <= 0) throw new Error('INSTALLATION_BUSY');
  try { process.kill(owner.pid, 0); throw new Error('INSTALLATION_BUSY'); }
  catch (error) { if (error.code !== 'ESRCH') throw new Error('INSTALLATION_BUSY'); }
}
async function localDirectories(root) {
  await assertDirectoryTree(root);
  for (const directory of [path.join(root, '.local'), path.join(root, '.local', 'updates')]) {
    await mkdir(directory, {recursive: true, mode: 0o700});
    await assertDirectoryTree(directory);
  }
}
async function hashServiceFiles(root, names) {
  const hash = createHash('sha256');
  for (const name of names) {
    const file = path.join(root, ...name.split('/'));
    await assertDirectoryTree(path.dirname(file));
    const stat = await regular(file);
    if (stat.size > 4 * 1024 * 1024) throw new Error('SERVICE_FILE_TOO_LARGE');
    const text = new TextDecoder('utf-8', {fatal: true}).decode(await readFile(file));
    const canonical = Buffer.from(text.replace(/\r\n/g, '\n'), 'utf8');
    hash.update(name + '\0' + canonical.length + '\0', 'utf8');
    hash.update(canonical);
    hash.update('\0');
  }
  return hash.digest('hex');
}
export async function serviceFingerprint(root) {
  await assertDirectoryTree(root);
  return hashServiceFiles(root, SERVICE_FILES);
}
// Fingerprint scheme 2: the release itself names the files that define its
// service contract (release.json `serviceFiles`), so a later release may drop
// the legacy sources without this updater rejecting it.
export async function declaredServiceFingerprint(root, release) {
  await assertDirectoryTree(root);
  return hashServiceFiles(root, declaredServiceFiles(release));
}
async function releaseMetadata(root) {
  const metadata = await readJSON(path.join(root, 'release.json'));
  assertVersion(metadata.version); assertPlatform(metadata.platform);
  if (metadata.updaterProtocol !== 1 || metadata.stateCompatibility !== 1 ||
      !HASH.test(metadata.serviceFingerprint ?? '')) throw new Error('INCOMPATIBLE_RELEASE');
  const fingerprintScheme = releaseFingerprintScheme(metadata);
  const computed = fingerprintScheme === 1 ? await serviceFingerprint(root) : await declaredServiceFingerprint(root, metadata);
  if (metadata.serviceFingerprint !== computed) throw new Error('SERVICE_FINGERPRINT_MISMATCH');
  return {...metadata, fingerprintScheme};
}
export async function inspectInstallation(installRoot) {
  const root = path.resolve(installRoot);
  await assertDirectoryTree(root);
  if (await exists(path.join(root, '.git'))) throw new Error('UNSUPPORTED_INSTALLATION');
  await assertDirectoryTree(path.join(root, '.local'));
  const installation = await readJSON(path.join(root, '.local', 'installation.json'));
  if (installation.schema !== 1 || !['portable', 'installed'].includes(installation.mode) ||
      installation.updaterProtocol !== 1) throw new Error('UNSUPPORTED_INSTALLATION');
  assertPlatform(installation.platform);
  const release = await releaseMetadata(root);
  if (installation.platform !== release.platform) throw new Error('PLATFORM_MISMATCH');
  return {installation, release};
}
function validateJob(job, id) {
  if (!job || job.schema !== 1 || job.id !== id || !UPDATE_PHASES.includes(job.phase)) throw new Error('INVALID_UPDATE_JOURNAL');
  assertVersion(job.targetVersion); assertVersion(job.fromVersion); assertPlatform(job.platform);
  if (job.stateCompatibility !== 1 || !HASH.test(job.serviceFingerprint ?? '')) throw new Error('INVALID_UPDATE_JOURNAL');
  if (job.moves !== undefined) {
    if (!Array.isArray(job.moves) || job.moves.length > MANAGED_PATHS.length) throw new Error('INVALID_UPDATE_JOURNAL');
    const seen = new Set();
    for (const move of job.moves) {
      if (!move || !MANAGED_PATHS.includes(move.relativePath) || seen.has(move.relativePath) ||
          ['hadOld', 'hasNew', 'oldMoved', 'newMoved'].some(key => typeof move[key] !== 'boolean'))
        throw new Error('INVALID_UPDATE_JOURNAL');
      seen.add(move.relativePath);
    }
  }
  return job;
}
async function readInternal(root, id) {
  const p = updatePaths(root, id);
  await assertDirectoryTree(p.directory);
  return validateJob(await readJSON(p.journal), id);
}
function publicJob(job) {
  const result = {id: job.id, targetVersion: job.targetVersion, phase: job.phase};
  for (const key of ['downloadedBytes', 'totalBytes', 'errorCode']) if (job[key] !== undefined) result[key] = job[key];
  return result;
}
export async function readUpdateJob(installRoot, jobId) { return publicJob(await readInternal(installRoot, jobId)); }
export async function readActiveUpdateJob(installRoot) {
  const root = path.resolve(installRoot), updates = path.join(root, '.local', 'updates');
  await assertDirectoryTree(root);
  if (!await exists(path.join(root, '.local'))) return null;
  await assertDirectoryTree(path.join(root, '.local'));
  if (!await exists(updates)) return null;
  await assertDirectoryTree(updates);
  const activeFile = path.join(updates, 'active.json');
  try {
    const active = await readJSON(activeFile);
    if (active.schema !== 1) throw new Error('INVALID_UPDATE_LOCK');
    assertJobId(active.jobId);
    return publicJob(await readInternal(root, active.jobId));
  } catch (error) {
    if (error.code === 'ENOENT' && !await exists(activeFile)) return null;
    throw error;
  }
}
async function assertActive(p, jobId) {
  let active;
  try { active = await readJSON(p.active); }
  catch (error) { if (error.code === 'ENOENT') throw new Error('UPDATE_NOT_ACTIVE'); throw error; }
  if (active.schema !== 1 || active.jobId !== jobId) throw new Error('UPDATE_NOT_ACTIVE');
}
async function releaseActive(p, jobId) {
  if (await exists(p.active)) { await assertActive(p, jobId); await rm(p.active); }
}
export async function createUpdateJob({installRoot, version, platform}) {
  assertVersion(version); assertPlatform(platform);
  const {release} = await inspectInstallation(installRoot);
  if (release.platform !== platform) throw new Error('PLATFORM_MISMATCH');
  const a = version.split('.').map(Number), b = release.version.split('.').map(Number);
  const firstDifference = a.findIndex((n, i) => n !== b[i]);
  if (firstDifference < 0 || a[firstDifference] <= b[firstDifference]) throw new Error('UPDATE_NOT_NEWER');
  const jobId = randomBytes(16).toString('hex'), p = updatePaths(installRoot, jobId);
  await localDirectories(p.root);
  await assertNoLiveProcessLock(p.root, 'updater');
  if (await exists(p.recovery)) throw new Error('UPDATE_RECOVERY_REQUIRED');
  let lock;
  try { lock = await open(p.active, 'wx', 0o600); }
  catch (error) { if (error.code === 'EEXIST') throw new Error('UPDATE_BUSY'); throw error; }
  try {
    await lock.writeFile(JSON.stringify({schema: 1, jobId}) + '\n'); await lock.sync();
    await mkdir(p.directory, {mode: 0o700});
    const job = {schema: 1, id: jobId, targetVersion: version, fromVersion: release.version, platform,
      stateCompatibility: release.stateCompatibility, serviceFingerprint: release.serviceFingerprint,
      phase: 'downloading', createdAt: Date.now()};
    await atomicJSON(p.journal, job);
  } catch (error) { await rm(p.active, {force: true}); throw error; }
  finally { await lock.close(); }
  return {jobId, archivePath: p.archivePath, stageRoot: p.stageRoot};
}
// Serialize metadata writes in-process; active.json prevents a second update job.
const queues = new Map();
async function serialized(key, operation) {
  const previous = queues.get(key) ?? Promise.resolve();
  const result = previous.catch(() => {}).then(operation);
  queues.set(key, result);
  try { return await result; } finally { if (queues.get(key) === result) queues.delete(key); }
}
export async function updateUpdateJob(installRoot, jobId, patch) {
  const p = updatePaths(installRoot, jobId);
  if (!patch || Object.keys(patch).some(key => !['phase', 'downloadedBytes', 'totalBytes', 'errorCode'].includes(key)))
    throw new Error('INVALID_JOB_PATCH');
  // Only pre-staging phases are writable through the server-facing progress API.
  if (patch.phase !== undefined && !['downloading', 'verifying', 'extracting'].includes(patch.phase))
    throw new Error('INVALID_JOB_TRANSITION');
  for (const key of ['downloadedBytes', 'totalBytes'])
    if (patch[key] !== undefined && (!Number.isSafeInteger(patch[key]) || patch[key] < 0 || patch[key] > 512 * 1024 * 1024))
      throw new Error('INVALID_JOB_PROGRESS');
  if (patch.errorCode !== undefined && !ERROR.test(patch.errorCode)) throw new Error('INVALID_ERROR_CODE');
  return serialized(p.journal, async () => {
    await assertActive(p, jobId);
    const job = await readInternal(installRoot, jobId);
    if (!['downloading', 'verifying', 'extracting'].includes(job.phase)) throw new Error('INVALID_JOB_TRANSITION');
    const next = {...job, ...patch};
    await atomicJSON(p.journal, next);
    return publicJob(next);
  });
}
export async function abandonUpdateJob(installRoot, jobId, errorCode = 'UPDATE_FAILED') {
  if (!ERROR.test(errorCode)) throw new Error('INVALID_ERROR_CODE');
  const p = updatePaths(installRoot, jobId);
  return serialized(p.journal, async () => {
    const job = await readInternal(installRoot, jobId);
    if (job.phase === 'failed' && !await exists(p.recovery)) return;
    await assertActive(p, jobId);
    if (!['downloading', 'verifying', 'extracting', 'staged'].includes(job.phase) || await exists(p.recovery))
      throw new Error('UPDATE_ALREADY_APPLYING');
    await atomicJSON(p.journal, {...job, phase: 'failed', errorCode});
    await rm(p.stageRoot, {recursive: true, force: true});
    await rm(p.archivePath, {force: true});
    await releaseActive(p, jobId);
  });
}
// Updater-critical files rechecked after staging, by target layout. Scheme 1 is
// the exact legacy list; scheme 2 replaces the tsx entry point by the compiled
// server and the plain-MJS scripts it runs beside.
const UPDATER_FILES = Object.freeze(['scripts/supervisor.mjs', 'scripts/update-core.mjs',
  'scripts/update-helper.mjs', 'scripts/update-bundle.mjs', 'scripts/podman-target.mjs']);
const LAYOUT_ENTRIES = Object.freeze({
  1: ['src/server/index.ts', 'node_modules/tsx/dist/loader.mjs'],
  2: ['dist/server/index.js', 'scripts/runtime-services.mjs', 'scripts/migrate-postgres.mjs', 'scripts/sqlite-schema.mjs'],
});
function updaterEntries(fingerprintScheme, platform) {
  return [...UPDATER_FILES, ...LAYOUT_ENTRIES[fingerprintScheme],
    platform === 'win32-x64' ? 'runtime/node.exe' : 'runtime/bin/node'];
}
async function validateStaged(p, job) {
  await assertCompleteUpdateTree(p.stageRoot, {version: job.targetVersion, platform: job.platform});
  const current = await releaseMetadata(p.root), next = await releaseMetadata(p.stageRoot);
  // A scheme 1 target must keep the installed service contract byte for byte. A
  // scheme 2 target carries its own explicit file list, which releaseMetadata
  // already matched; returning to the legacy layout is never an update path.
  const compatible = next.fingerprintScheme === 2 ||
    (current.fingerprintScheme === 1 && next.serviceFingerprint === job.serviceFingerprint);
  if (current.version !== job.fromVersion || current.platform !== job.platform ||
      current.serviceFingerprint !== job.serviceFingerprint ||
      next.version !== job.targetVersion || next.platform !== job.platform ||
      next.stateCompatibility !== job.stateCompatibility || !compatible)
    throw new Error('INCOMPATIBLE_UPDATE');
  const pkg = await readJSON(path.join(p.stageRoot, 'package.json'));
  if (pkg.version !== job.targetVersion) throw new Error('PACKAGE_VERSION_MISMATCH');
  for (const name of updaterEntries(next.fingerprintScheme, job.platform))
    await regular(path.join(p.stageRoot, ...name.split('/')));
}
export async function stageUpdateJob({installRoot, jobId}) {
  const p = updatePaths(installRoot, jobId);
  return serialized(p.journal, async () => {
    await assertActive(p, jobId);
    const job = await readInternal(installRoot, jobId);
    if (!['downloading', 'verifying', 'extracting'].includes(job.phase)) throw new Error('INVALID_JOB_TRANSITION');
    await atomicJSON(p.journal, {...job, phase: 'extracting'});
    try {
      await extractUpdateBundle({archive: p.archivePath, stageRoot: p.stageRoot,
        expected: {version: job.targetVersion, platform: job.platform}});
      await validateStaged(p, job);
      await atomicJSON(p.journal, {...job, phase: 'staged'});
    } catch (error) {
      await atomicJSON(p.journal, {...job, phase: 'failed', errorCode: 'STAGING_FAILED'});
      await rm(p.stageRoot, {recursive: true, force: true});
      await rm(p.archivePath, {force: true});
      await releaseActive(p, jobId);
      throw error;
    }
  });
}
export async function prepareUpdateHandoff(installRoot, jobId) {
  const p = updatePaths(installRoot, jobId);
  await assertActive(p, jobId);
  const job = await readInternal(installRoot, jobId);
  if (job.phase !== 'staged') throw new Error('UPDATE_NOT_STAGED');
  await validateStaged(p, job);
  if (await exists(p.recovery)) throw new Error('UPDATE_RECOVERY_REQUIRED');
  await mkdir(p.helperRoot, {mode: 0o700});
  for (const name of ['update-helper.mjs', 'update-core.mjs', 'update-bundle.mjs']) {
    await regular(path.join(HERE, name));
    await copyFile(path.join(HERE, name), path.join(p.helperRoot, name));
  }
  await mkdir(path.dirname(p.rescueNode), {recursive: true, mode: 0o700});
  await assertDirectoryTree(path.dirname(p.rescueNode));
  const temporary = `${p.rescueNode}.${jobId}.tmp`;
  await copyFile(process.execPath, temporary);
  await chmod(temporary, 0o700);
  if (await exists(p.rescueNode)) await regular(p.rescueNode);
  await renameWithRetry(rename, temporary, p.rescueNode);
  // Recovery marker exists before any shutdown or mutation of managed files.
  await atomicJSON(p.recovery, {schema: 1, jobId});
  await atomicJSON(p.journal, {...job, phase: 'draining'});
  return {node: p.rescueNode, helper: path.join(p.helperRoot, 'update-helper.mjs')};
}
export async function cancelUpdateHandoff(installRoot, jobId, errorCode = 'UPDATE_DRAIN_TIMEOUT') {
  if (!ERROR.test(errorCode)) throw new Error('INVALID_ERROR_CODE');
  const p = updatePaths(installRoot, jobId);
  await assertActive(p, jobId);
  const job = await readInternal(installRoot, jobId);
  if (job.phase !== 'draining' || job.moves) throw new Error('UPDATE_ALREADY_SWITCHING');
  await atomicJSON(p.journal, {...job, phase: 'failed', errorCode});
  await clearRecovery(p, jobId);
}
async function safeManaged(p, base, name) {
  if (!MANAGED_PATHS.includes(name)) throw new Error('UNMANAGED_PATH');
  await assertDirectoryTree(base);
  const target = path.join(base, name);
  if (await exists(target)) {
    const stat = await lstat(target);
    if (stat.isSymbolicLink() || (!stat.isFile() && !stat.isDirectory())) throw new Error('UNSAFE_MANAGED_PATH');
  }
  return target;
}
async function durableRename(source, destination) {
  await renameWithRetry(rename, source, destination);
  if (process.platform !== 'win32') for (const parent of new Set([path.dirname(source), path.dirname(destination)])) {
    const directory = await open(parent, 'r');
    try { await directory.sync(); } finally { await directory.close(); }
  }
}
async function clearRecovery(p, jobId) {
  let hasMarker = false;
  if (await exists(p.recovery)) {
    const marker = await readJSON(p.recovery);
    if (marker.schema !== 1 || marker.jobId !== jobId) throw new Error('INVALID_RECOVERY_MARKER');
    hasMarker = true;
  }
  // Keep the recovery marker until active.json is gone. The reverse order can
  // strand a terminal active lock forever if the process dies between unlinks.
  await releaseActive(p, jobId);
  if (hasMarker) await rm(p.recovery);
  // Backups and journals are deliberately retained; prepared payloads are not.
  await rm(p.archivePath, {force: true}).catch(() => {});
  await rm(p.stageRoot, {recursive: true, force: true}).catch(() => {});
}
async function rollback(p, job, errorCode = 'UPDATE_ROLLED_BACK') {
  const next = {...job, phase: 'rolled-back', errorCode};
  // Infer completion from filesystem too: a crash can follow rename but precede journal flush.
  for (const move of [...(job.moves ?? [])].reverse()) {
    const target = await safeManaged(p, p.root, move.relativePath);
    const backup = await safeManaged(p, p.backupRoot, move.relativePath);
    if (await exists(backup)) {
      await rm(target, {recursive: true, force: true});
      await durableRename(backup, target);
    } else if (!move.hadOld && !await exists(path.join(p.stageRoot, move.relativePath))) {
      await rm(target, {recursive: true, force: true});
    } else if (move.hadOld && !await exists(target)) {
      throw new Error('ROLLBACK_SOURCE_MISSING');
    }
  }
  await atomicJSON(p.journal, next);
  await clearRecovery(p, job.id);
  return publicJob(next);
}
export async function recoverPendingUpdate(installRoot) {
  const root = path.resolve(installRoot);
  await localDirectories(root);
  const markerPath = path.join(root, '.local', 'updates', 'recovery.json');
  if (!await exists(markerPath)) {
    const activePath = path.join(root, '.local', 'updates', 'active.json');
    if (!await exists(activePath)) return null;
    // An interrupted download/staging has no recovery marker and never touched
    // application files. Reconcile it only when no process can still own it.
    await assertNoLiveSupervisor(root);
    await assertNoLiveProcessLock(root, 'updater');
    const active = await readJSON(activePath);
    if (active.schema !== 1) throw new Error('INVALID_UPDATE_LOCK');
    assertJobId(active.jobId);
    const p = updatePaths(root, active.jobId), job = await readInternal(root, active.jobId);
    if (['draining', 'switching', 'checking'].includes(job.phase)) throw new Error('RECOVERY_MARKER_MISSING');
    // A downloaded and verified bundle may be reused, but only a fresh explicit
    // apply request may ever produce the recovery marker and start a handoff.
    if (job.phase === 'staged') return publicJob(job);
    const terminal = ['committed', 'rolled-back', 'failed'].includes(job.phase)
      ? job : {...job, phase: 'failed', errorCode: 'UPDATE_INTERRUPTED'};
    await atomicJSON(p.journal, terminal);
    await clearRecovery(p, job.id);
    return publicJob(terminal);
  }
  const marker = await readJSON(markerPath);
  if (marker.schema !== 1) throw new Error('INVALID_RECOVERY_MARKER');
  assertJobId(marker.jobId);
  const p = updatePaths(root, marker.jobId), job = await readInternal(root, marker.jobId);
  if (job.phase === 'committed' || job.phase === 'rolled-back') {
    await clearRecovery(p, job.id); return publicJob(job);
  }
  if (!['staged', 'draining', 'switching', 'checking'].includes(job.phase)) throw new Error('INVALID_RECOVERY_STATE');
  await assertNoLiveSupervisor(root);
  if (!await exists(p.backupRoot)) await mkdir(p.backupRoot, {mode: 0o700});
  return rollback(p, job);
}
export async function applyStagedUpdate({installRoot, jobId, startAndCheck = startUpdatedSupervisor, checkpoint}) {
  const p = updatePaths(installRoot, jobId);
  await assertActive(p, jobId);
  let job = await readInternal(installRoot, jobId);
  if (job.phase !== 'draining') throw new Error('UPDATE_NOT_DRAINED');
  await assertNoLiveSupervisor(p.root);
  await validateStaged(p, job);
  const marker = await readJSON(p.recovery);
  if (marker.schema !== 1 || marker.jobId !== jobId) throw new Error('INVALID_RECOVERY_MARKER');
  await mkdir(p.backupRoot, {mode: 0o700});
  const moves = [];
  for (const relativePath of MANAGED_PATHS) {
    const target = await safeManaged(p, p.root, relativePath);
    const stage = await safeManaged(p, p.stageRoot, relativePath);
    moves.push({relativePath, hadOld: await exists(target), hasNew: await exists(stage), oldMoved: false, newMoved: false});
  }
  job = {...job, phase: 'switching', moves};
  await atomicJSON(p.journal, job);
  let instance;
  try {
    for (const move of moves) {
      if (move.hadOld) {
        await durableRename(path.join(p.root, move.relativePath), path.join(p.backupRoot, move.relativePath));
        await checkpoint?.('old-renamed', move.relativePath);
        move.oldMoved = true; await atomicJSON(p.journal, job);
      }
      if (move.hasNew) {
        await durableRename(path.join(p.stageRoot, move.relativePath), path.join(p.root, move.relativePath));
        await checkpoint?.('new-renamed', move.relativePath);
        move.newMoved = true; await atomicJSON(p.journal, job);
      }
    }
    job.phase = 'checking'; await atomicJSON(p.journal, job);
    instance = await startAndCheck({installRoot: p.root, version: job.targetVersion, jobId});
    // A custom checker must signal success explicitly, never by returning undefined.
    if (!instance || instance.healthy !== true) throw new Error('UPDATE_HEALTH_FAILED');
    job.phase = 'committed'; await atomicJSON(p.journal, job);
    await clearRecovery(p, jobId);
    instance.release?.();
    return publicJob(job);
  } catch (error) {
    if (error.code === 'NEW_INSTANCE_STOP_FAILED') throw error;
    try { await instance?.stop?.(); }
    catch { throw new Error('NEW_INSTANCE_STOP_FAILED', {cause: error}); }
    await rollback(p, job, 'UPDATE_HEALTH_FAILED');
    throw error;
  }
}
async function stopOwned(child) {
  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
  if (child.connected) child.send({type: 'supervisor-stop'});
  for (let i = 0; i < 50; i++) {
    if (child.exitCode !== null || child.signalCode !== null) return;
    await delay(100);
  }
  if (process.platform === 'win32') {
    await new Promise((resolve, reject) => {
      const killer = spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], {stdio: 'ignore'});
      killer.once('error', reject); killer.once('exit', code => code === 0 ? resolve() : reject(new Error('STOP_FAILED')));
    });
  } else child.kill('SIGKILL');
  for (let i = 0; i < 30 && child.exitCode === null && child.signalCode === null; i++) await delay(100);
  if (child.exitCode === null && child.signalCode === null) throw new Error('STOP_FAILED');
}
export async function startUpdatedSupervisor({installRoot, version, jobId}) {
  const instanceId = randomBytes(24).toString('hex');
  const node = path.join(installRoot, 'runtime', process.platform === 'win32' ? 'node.exe' : 'bin/node');
  const log = openSync(path.join(installRoot, '.local', 'update-supervisor.log'), 'a', 0o600);
  let child;
  try {
    child = spawn(node, [path.join(installRoot, 'scripts', 'supervisor.mjs')], {
      // The committed supervisor must outlive this helper on Windows too:
      // disconnect()/unref() alone do not escape libuv's parent Job Object.
      cwd: installRoot, detached: true, windowsHide: true,
      env: {...process.env, FT_NEXT_EXPECTED_INSTANCE: instanceId, FT_NEXT_UPDATE_JOB_ID: jobId, FT_NEXT_NO_BROWSER: '1'},
      stdio: ['ignore', log, log, 'ipc'],
    });
  } finally { closeSync(log); }
  let spawnError;
  child.on('error', error => { spawnError = error; });
  const port = Number(process.env.FT_NEXT_PORT || process.env.NEXT_PORT || 4318);
  try {
    for (let i = 0; i < 180; i++) {
      if (spawnError) throw spawnError;
      if (child.exitCode !== null || child.signalCode !== null) throw new Error('NEW_SUPERVISOR_EXITED');
      try {
        const response = await fetch(`http://127.0.0.1:${port}/api/health`, {signal: AbortSignal.timeout(1000)});
        if (response.ok) {
          const data = await response.json();
          if (data.app === 'Ft_Next' && data.status === 'ok' && data.appVersion === version && data.instanceId === instanceId)
            return {healthy: true, stop: () => stopOwned(child), release() {
              if (child.connected) child.send({type: 'update-commit', jobId});
              if (child.connected) child.disconnect();
              child.unref();
            }};
        }
      } catch {}
      await delay(250);
    }
    throw new Error('UPDATE_HEALTH_TIMEOUT');
  } catch (error) {
    try { await stopOwned(child); }
    catch (stopError) {
      const failure = new Error('NEW_INSTANCE_STOP_FAILED', {cause: stopError});
      failure.code = 'NEW_INSTANCE_STOP_FAILED'; throw failure;
    }
    throw error;
  }
}
