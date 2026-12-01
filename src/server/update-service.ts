import https from 'node:https';
import {createHash, randomBytes} from 'node:crypto';
import {lstat, open, unlink} from 'node:fs/promises';
import path from 'node:path';
import {declaredServiceFiles} from '../../scripts/update-bundle.mjs';
import {managedLaunch} from './lifecycle.js';
import type {PublicUpdateJob} from '../../scripts/update-core.mjs';
export type {PublicUpdateJob} from '../../scripts/update-core.mjs';

const REPOSITORY = 'Eldayia/ft_next';
const API = `https://api.github.com/repos/${REPOSITORY}/releases/latest`;
const BASE = `https://github.com/${REPOSITORY}/releases/`;
const TTL = 24 * 60 * 60 * 1000;
export const MAX_UPDATE_BYTES = 512 * 1024 * 1024;
export type UpdatePlatform = 'linux-x64' | 'win32-x64' | 'darwin-arm64';
export const UPDATE_PLATFORMS: readonly UpdatePlatform[] = ['linux-x64', 'win32-x64', 'darwin-arm64'];
const isUpdatePlatform = (value: unknown): value is UpdatePlatform => UPDATE_PLATFORMS.includes(value as UpdatePlatform);
// Updaters up to 0.4.0 reject update-manifest.json as soon as it lists more than
// the two historical platforms. That file stays Linux/Windows only; every later
// platform gets its own single-artifact manifest with the same schema.
export const manifestFilename = (platform: UpdatePlatform) =>
  platform === 'linux-x64' || platform === 'win32-x64' ? 'update-manifest.json' : `update-manifest-${platform}.json`;
export interface UpdateArtifact {
  platform: UpdatePlatform; filename: string; format: 'ftnext-gzip-v1'; bytes: number;
  sha256: string; expandedBytes: number; entries: number; nodeVersion: string;
}
export interface UpdateManifest {
  schema: 1; repository: 'Eldayia/ft_next'; version: string; tag: string; commit: string;
  minUpdaterProtocol: 1; stateCompatibility: 1; serviceFingerprint: string; artifacts: UpdateArtifact[];
  // Fingerprint scheme 2: the release names the files its serviceFingerprint covers, so
  // a later release may drop the legacy layout. Both fields come together or not at all.
  fingerprintScheme?: 2; serviceFiles?: string[];
}
export interface UpdateStatus {
  currentVersion: string; latestVersion?: string; releaseUrl?: string; available: boolean;
  supported: boolean; unsupportedReason?: string; offerId?: string; cachedUntil: number;
  activeJob?: PublicUpdateJob;
}
export const validJobId = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
export const stableVersion = (value: unknown): value is string => typeof value === 'string' &&
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(value) && value.split('.').every(x => Number.isSafeInteger(Number(x)));
const newer = (a: string, b: string) => {
  const aa = a.split('.').map(Number), bb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (aa[i] !== bb[i]) return aa[i] > bb[i];
  return false;
};
const hash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const positive = (value: unknown, max: number): value is number => Number.isSafeInteger(value) && Number(value) > 0 && Number(value) <= max;
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const keys = (value: Record<string, unknown>, expected: string[]) => Object.keys(value).sort().join(',') === expected.sort().join(',');
export const updateError = (code: string, status = 409) => Object.assign(new Error(code), {code, status});
const MANIFEST_KEYS = ['schema', 'repository', 'version', 'tag', 'commit', 'minUpdaterProtocol',
  'stateCompatibility', 'serviceFingerprint', 'artifacts'];
const SCHEME_2_MANIFEST_KEYS = [...MANIFEST_KEYS, 'fingerprintScheme', 'serviceFiles'];
// A legacy manifest must name the installed service contract exactly. A scheme 2
// manifest declares its own file list, which the updater verifies against the
// staged files: a different fingerprint is then not a mismatch.
export const declaresServiceContract = (manifest: UpdateManifest, installed: string | undefined) =>
  manifest.fingerprintScheme === 2 || manifest.serviceFingerprint === installed;

export function parseUpdateManifest(value: unknown): UpdateManifest {
  const bad = () => { throw updateError('INVALID_MANIFEST', 502); };
  if (!object(value)) return bad();
  // Exactly one of the two known shapes: the historical manifest, or a scheme 2
  // release declaring the files its fingerprint covers. Anything else is unknown.
  const scheme2 = keys(value, SCHEME_2_MANIFEST_KEYS);
  if (!scheme2 && !keys(value, MANIFEST_KEYS)) return bad();
  if (scheme2) {
    if (value.fingerprintScheme !== 2) return bad();
    try { declaredServiceFiles(value); } catch { return bad(); }
  }
  if (value.schema !== 1 || value.repository !== REPOSITORY || !stableVersion(value.version) || value.tag !== `v${value.version}` ||
      typeof value.commit !== 'string' || !/^[a-f0-9]{40}$/.test(value.commit) || value.minUpdaterProtocol !== 1 ||
      value.stateCompatibility !== 1 || !hash(value.serviceFingerprint) || !Array.isArray(value.artifacts) ||
      value.artifacts.length < 1 || value.artifacts.length > UPDATE_PLATFORMS.length) return bad();
  const platforms = new Set();
  for (const a of value.artifacts) {
    if (!object(a) || !keys(a, ['platform', 'filename', 'format', 'bytes', 'sha256', 'expandedBytes', 'entries', 'nodeVersion']) ||
        !isUpdatePlatform(a.platform) || platforms.has(a.platform) ||
        a.filename !== `Ft_Next-v${value.version}-${a.platform}.update.gz` || a.format !== 'ftnext-gzip-v1' ||
        !positive(a.bytes, MAX_UPDATE_BYTES) || !hash(a.sha256) || !positive(a.expandedBytes, 2 * 1024 ** 3) ||
        !positive(a.entries, 100_000) || typeof a.nodeVersion !== 'string' || !stableVersion(a.nodeVersion.replace(/^v/, ''))) return bad();
    platforms.add(a.platform);
  }
  return value as unknown as UpdateManifest;
}

export interface NetworkResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: AsyncIterable<Uint8Array>;
  destroy(): void;
}
export type NetworkTransport = (url: string, signal: AbortSignal) => Promise<NetworkResponse>;
const networkTransport: NetworkTransport = (url, signal) => new Promise((resolve, reject) => {
  const req = https.get(url, {signal, headers: {'User-Agent': 'Ft_Next', Accept: url === API ? 'application/vnd.github+json' : 'application/octet-stream'}}, res => {
    resolve({status: res.statusCode ?? 0, headers: res.headers, body: res, destroy: () => res.destroy()});
  });
  req.once('error', reject);
});
function assetURL(version: string, name: string) { return `${BASE}download/v${version}/${name}`; }
function permitted(url: string, initial: string) {
  const u = new URL(url);
  if (u.protocol !== 'https:' || u.username || u.password || u.port || u.hash) return false;
  if (initial === API) return url === API;
  return url === initial || (u.hostname === 'release-assets.githubusercontent.com' && u.pathname.startsWith('/'));
}
export function createUpdateNetwork(transport: NetworkTransport = networkTransport, timeoutMs = 120_000) {
  async function response(initial: string, signal: AbortSignal): Promise<NetworkResponse> {
    let url = initial;
    for (let hop = 0; hop <= 3; hop++) {
      if (!permitted(url, initial)) throw updateError('UNSAFE_DOWNLOAD_URL', 502);
      const res = await transport(url, signal);
      if ([301, 302, 303, 307, 308].includes(res.status)) {
        const location = res.headers.location; res.destroy();
        if (hop === 3 || typeof location !== 'string') throw updateError('UNSAFE_DOWNLOAD_URL', 502);
        url = new URL(location, url).href;
        continue;
      }
      if (res.status !== 200) { res.destroy(); throw updateError('DOWNLOAD_HTTP_ERROR', 502); }
      return res;
    }
    throw updateError('UNSAFE_DOWNLOAD_URL', 502);
  }
  async function consume(initial: string, max: number, consumeChunk: (chunk: Buffer) => Promise<void>, expected?: number) {
    const controller = new AbortController();
    let res: NetworkResponse | undefined, expired = false;
    const budget = initial === API || /\/update-manifest(?:-[a-z0-9-]+)?\.json$/.test(initial) ? Math.min(timeoutMs, 10_000) : timeoutMs;
    const timer = setTimeout(() => { expired = true; controller.abort(); res?.destroy(); }, budget);
    try {
      res = await response(initial, controller.signal);
      const length = res.headers['content-length'];
      if (length !== undefined && (typeof length !== 'string' || !/^\d+$/.test(length) || !Number.isSafeInteger(Number(length)) ||
          Number(length) > max || (expected !== undefined && Number(length) !== expected))) throw updateError('DOWNLOAD_SIZE_MISMATCH', 502);
      const encoding = res.headers['content-encoding'];
      if (encoding && encoding !== 'identity') throw updateError('DOWNLOAD_ENCODING', 502);
      let bytes = 0;
      for await (const part of res.body) {
        const chunk = Buffer.from(part); bytes += chunk.length;
        if (expired) throw updateError('DOWNLOAD_TIMEOUT', 502);
        if (bytes > max || (expected !== undefined && bytes > expected)) throw updateError('DOWNLOAD_SIZE_MISMATCH', 502);
        await consumeChunk(chunk);
      }
      if (expired) throw updateError('DOWNLOAD_TIMEOUT', 502);
      if (expected !== undefined && bytes !== expected) throw updateError('DOWNLOAD_SIZE_MISMATCH', 502);
    } catch (e) {
      if (expired) throw updateError('DOWNLOAD_TIMEOUT', 502);
      throw e;
    } finally { clearTimeout(timer); res?.destroy(); }
  }
  async function json(url: string, limit: number, digest?: string | null, expected?: number) {
    const chunks: Buffer[] = [], sha = createHash('sha256');
    await consume(url, limit, async chunk => { chunks.push(chunk); sha.update(chunk); }, expected);
    if (digest != null && digest !== `sha256:${sha.digest('hex')}`) throw updateError('DOWNLOAD_HASH_MISMATCH', 502);
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown; }
    catch { throw updateError('INVALID_METADATA', 502); }
  }
  async function latest(platform: UpdatePlatform = 'linux-x64') {
    if (!isUpdatePlatform(platform)) throw updateError('UNSUPPORTED_PLATFORM', 409);
    const manifestName = manifestFilename(platform);
    const r = await json(API, 256 * 1024);
    if (!object(r) || r.draft !== false || r.prerelease !== false || typeof r.tag_name !== 'string' ||
        !r.tag_name.startsWith('v') || !stableVersion(r.tag_name.slice(1)) ||
        r.html_url !== `${BASE}tag/${r.tag_name}` || !Array.isArray(r.assets)) throw updateError('INVALID_METADATA', 502);
    const version = r.tag_name.slice(1);
    const assets = new Map<string, {size: number; digest: string | null}>();
    for (const a of r.assets) {
      if (!object(a) || typeof a.name !== 'string') continue;
      if (assets.has(a.name)) throw updateError('INVALID_METADATA', 502);
      if (a.browser_download_url !== assetURL(version, a.name) || !positive(a.size, MAX_UPDATE_BYTES) ||
          !(a.digest == null || typeof a.digest === 'string' && /^sha256:[a-f0-9]{64}$/.test(a.digest))) throw updateError('INVALID_METADATA', 502);
      assets.set(a.name, {size: a.size, digest: a.digest as string | null ?? null});
    }
    const metadata = assets.get(manifestName);
    if (!metadata || metadata.size > 128 * 1024) throw updateError('INVALID_METADATA', 502);
    const manifest = parseUpdateManifest(await json(assetURL(version, manifestName), 128 * 1024, metadata.digest, metadata.size));
    if (manifest.version !== version) throw updateError('INVALID_MANIFEST', 502);
    for (const artifact of manifest.artifacts) {
      const a = assets.get(artifact.filename);
      if (!a || a.size !== artifact.bytes || a.digest !== null && a.digest !== `sha256:${artifact.sha256}`) throw updateError('INVALID_METADATA', 502);
    }
    return {manifest, releaseUrl: `${BASE}tag/v${version}`};
  }
  async function download(manifest: UpdateManifest, artifact: UpdateArtifact, archivePath: string,
    progress: (bytes: number) => Promise<void> = async () => {}) {
    // The only path comes from createUpdateJob, never from an HTTP request.
    const file = await open(archivePath, 'wx', 0o600);
    let complete = false;
    try {
      const sha = createHash('sha256'); let bytes = 0;
      await consume(assetURL(manifest.version, artifact.filename), MAX_UPDATE_BYTES, async chunk => {
        sha.update(chunk); await file.writeFile(chunk); bytes += chunk.length; await progress(bytes);
      }, artifact.bytes);
      if (sha.digest('hex') !== artifact.sha256) throw updateError('DOWNLOAD_HASH_MISMATCH', 502);
      await file.sync(); complete = true;
    } finally { await file.close(); if (!complete) await unlink(archivePath).catch(() => {}); }
  }
  return {latest, download};
}

export type UpdateCore = Pick<typeof import('../../scripts/update-core.mjs'),
  'serviceFingerprint' | 'inspectInstallation' | 'createUpdateJob' | 'stageUpdateJob' | 'readUpdateJob' | 'readActiveUpdateJob' | 'updateUpdateJob' | 'abandonUpdateJob'> &
  Partial<Pick<typeof import('../../scripts/update-core.mjs'), 'declaredServiceFingerprint'>>;
async function loadCore(): Promise<UpdateCore> {
  return await import('../../scripts/update-core.mjs');
}
export interface InstallationSupport {supported: boolean; reason?: string; platform?: UpdatePlatform; serviceFingerprint?: string}
export async function installationSupport(root: string, core: UpdateCore, supervised = managedLaunch()): Promise<InstallationSupport> {
  const no = (reason: string) => ({supported: false, reason});
  if (!supervised) return no('UNSUPERVISED');
  const platform = `${process.platform}-${process.arch}`;
  if (!isUpdatePlatform(platform)) return no('UNSUPPORTED_PLATFORM');
  try {
    try { await lstat(path.join(root, '.git')); return no('SOURCE_CHECKOUT'); } catch (e: any) { if (e.code !== 'ENOENT') throw e; }
    const {installation: marker, release} = await core.inspectInstallation(root);
    if (marker.schema !== 1 || !['portable', 'installed'].includes(marker.mode) || marker.platform !== platform || marker.updaterProtocol !== 1 ||
        release.updaterProtocol !== 1 || release.stateCompatibility !== 1 || release.platform !== platform || !hash(release.serviceFingerprint))
      return no('INVALID_INSTALLATION');
    // The installed release's own scheme decides how its fingerprint is recomputed.
    const declared = core.declaredServiceFingerprint;
    if (release.fingerprintScheme === 2 && !declared) return no('INVALID_INSTALLATION');
    const fingerprint = declared && release.fingerprintScheme === 2 ? await declared(root, release) : await core.serviceFingerprint(root);
    if (fingerprint !== release.serviceFingerprint) return no('SERVICE_MISMATCH');
    return {supported: true, platform, serviceFingerprint: fingerprint};
  } catch { return no('INVALID_INSTALLATION'); }
}
export interface UpdateService {
  status(): Promise<UpdateStatus>;
  prepare(offerId: string): Promise<string>;
  job(jobId: string): Promise<PublicUpdateJob>;
  apply(jobId: string): Promise<string>;
  abortApply?(jobId: string): void;
}
export function createUpdateService(options: {
  root: string; version: string;
  core?: UpdateCore; network?: ReturnType<typeof createUpdateNetwork>;
  support?: () => Promise<InstallationSupport>;
  notification: () => Promise<{latestVersion?: string; releaseUrl?: string; available: boolean; cachedUntil: number}>;
  apply: (jobId: string) => Promise<void>;
  now?: () => number; enabled?: () => boolean;
}): UpdateService {
  const now = options.now ?? Date.now, network = options.network ?? createUpdateNetwork();
  const enabled = options.enabled ?? (() => process.env.FT_NEXT_UPDATE_CHECK !== '0');
  let corePromise: Promise<UpdateCore> | undefined;
  const core = () => corePromise ??= options.core ? Promise.resolve(options.core) : loadCore();
  const support = options.support ?? (async () => installationSupport(options.root, await core()));
  type Offer = {id: string; until: number; manifest: UpdateManifest; artifact: UpdateArtifact};
  let offer: Offer | undefined, cache: UpdateStatus | undefined, statusFlight: Promise<UpdateStatus> | undefined;
  let busy = false, activeJob: string | undefined, applying: string | undefined;
  let initialization: Promise<void> | undefined;
  function initialize() {
    // Run once before this instance creates its first download. A restarted
    // server cannot own a previous instance's incomplete download/extraction.
    return initialization ??= (async () => {
      const c = await core(), active = await c.readActiveUpdateJob(options.root);
      if (active && ['downloading', 'verifying', 'extracting'].includes(active.phase) && (await support()).supported) {
        try { await c.abandonUpdateJob(options.root, active.id, 'UPDATE_INTERRUPTED'); }
        catch (error: any) {
          // The core owns recovery/helper locks. Never remove those files or
          // force a job unlocked when a handoff is already in progress.
          if (error?.message !== 'UPDATE_ALREADY_APPLYING') throw error;
        }
      }
    })().catch(error => { initialization = undefined; throw error; });
  }
  async function currentJob() {
    await initialize();
    const value = await (await core()).readActiveUpdateJob(options.root);
    activeJob = value?.id;
    return value ? publicJob(value) : null;
  }
  async function offerStatus(): Promise<UpdateStatus> {
    if (cache && cache.cachedUntil > now()) return cache;
    if (statusFlight) return statusFlight;
    statusFlight = (async () => {
      const notification = await options.notification();
      const base: UpdateStatus = {currentVersion: options.version, ...notification, supported: false};
      let installation: InstallationSupport;
      try { installation = await support(); } catch { installation = {supported: false, reason: 'INVALID_INSTALLATION'}; }
      if (!installation.supported) return {...base, unsupportedReason: installation.reason};
      if (!enabled()) return {...base, supported: true};
      try {
        const {manifest, releaseUrl} = await network.latest(installation.platform);
        const artifact = manifest.artifacts.find(a => a.platform === installation.platform);
        const until = now() + TTL;
        const info = {currentVersion: options.version, latestVersion: manifest.version, releaseUrl,
          available: stableVersion(options.version) && newer(manifest.version, options.version), supported: true, cachedUntil: until};
        if (!artifact) return {...info, supported: false, unsupportedReason: 'UNSUPPORTED_PLATFORM'};
        if (!declaresServiceContract(manifest, installation.serviceFingerprint)) return {...info, supported: false, unsupportedReason: 'SERVICE_MISMATCH'};
        if (info.available) { offer = {id: randomBytes(32).toString('hex'), until, manifest, artifact}; return {...info, offerId: offer.id}; }
        return info;
      } catch { return {...base, unsupportedReason: 'UPDATE_METADATA_UNAVAILABLE', cachedUntil: now() + 60_000}; }
    })().then(value => { cache = value; return value; }).finally(() => { statusFlight = undefined; });
    return statusFlight;
  }
  async function status(): Promise<UpdateStatus> {
    const info = await offerStatus(), current = await currentJob();
    // Never cache a job snapshot with release metadata: stage/drain/progress
    // changes and a resumed job must remain observable on every status read.
    return {...info, ...(current ? {activeJob: current} : {})};
  }
  async function prepare(offerId: string) {
    // Do not refresh an expired offer implicitly: consent binds to this exact
    // in-memory manifest and artifact, not whichever release is latest now.
    const installation = await support();
    if (!installation.supported) throw updateError('UNSUPPORTED_INSTALLATION');
    if (!offer || offer.id !== offerId || offer.until <= now()) throw updateError('OFFER_EXPIRED');
    if (busy || activeJob || applying) throw updateError('UPDATE_BUSY');
    if (!declaresServiceContract(offer.manifest, installation.serviceFingerprint)) throw updateError('UNSUPPORTED_INSTALLATION');
    busy = true;
    const chosen = offer;
    try {
      if (await currentJob()) throw updateError('UPDATE_BUSY');
      const c = await core();
      const job = await c.createUpdateJob({installRoot: options.root, version: chosen.manifest.version,
        platform: chosen.artifact.platform});
      if (!validJobId(job.jobId)) throw updateError('INVALID_JOB', 500);
      activeJob = job.jobId;
      // Deliberately detach only after durable job creation. All failures are
      // recorded by the core; no filesystem path reaches the public API.
      void (async () => {
        try {
          await c.updateUpdateJob(options.root, job.jobId, {phase: 'downloading', totalBytes: chosen.artifact.bytes, downloadedBytes: 0});
          let last = 0;
          await network.download(chosen.manifest, chosen.artifact, job.archivePath, async bytes => {
            if (bytes - last >= 1024 * 1024 || bytes === chosen.artifact.bytes) {
              last = bytes; await c.updateUpdateJob(options.root, job.jobId, {downloadedBytes: bytes});
            }
          });
          await c.updateUpdateJob(options.root, job.jobId, {phase: 'verifying'});
          await c.stageUpdateJob({installRoot: options.root, jobId: job.jobId});
        } catch (e: any) {
          await c.abandonUpdateJob(options.root, job.jobId, safeErrorCode(e?.code)).catch(() => {});
          activeJob = undefined;
        } finally { busy = false; }
      })();
      return job.jobId;
    } catch (e: any) {
      busy = false;
      if (e?.message === 'UPDATE_BUSY') throw updateError('UPDATE_BUSY');
      throw e;
    }
  }
  async function job(jobId: string) {
    if (!validJobId(jobId)) throw updateError('INVALID_JOB_ID', 400);
    try { return publicJob(await (await core()).readUpdateJob(options.root, jobId)); }
    catch (e: any) { if (e?.code === 'ENOENT') throw updateError('JOB_NOT_FOUND', 404); throw e; }
  }
  async function apply(jobId: string) {
    if (!validJobId(jobId)) throw updateError('INVALID_JOB_ID', 400);
    if (!(await support()).supported) throw updateError('UNSUPPORTED_INSTALLATION');
    if (busy || applying) throw updateError('UPDATE_BUSY');
    applying = jobId;
    try {
      const current = await currentJob();
      const value = await job(jobId);
      if (value.phase !== 'staged') throw updateError('JOB_NOT_STAGED');
      if (!current || current.id !== jobId) throw updateError('UPDATE_BUSY');
      await options.apply(jobId);
      return jobId;
    } catch (e) { applying = undefined; throw e; }
  }
  return {status, prepare, job, apply, abortApply(jobId: string) {
    if (activeJob === jobId) activeJob = undefined;
    if (applying === jobId) applying = undefined;
  }};
}
function safeErrorCode(value: unknown) {
  const permitted = ['DOWNLOAD_TIMEOUT', 'DOWNLOAD_SIZE_MISMATCH', 'DOWNLOAD_HASH_MISMATCH', 'DOWNLOAD_HTTP_ERROR',
    'DOWNLOAD_ENCODING', 'UNSAFE_DOWNLOAD_URL', 'INVALID_MANIFEST', 'INVALID_ARCHIVE', 'INVALID_METADATA', 'ENOSPC',
    'STAGING_FAILED', 'UPDATE_DRAIN_TIMEOUT', 'UPDATE_HANDOFF_FAILED', 'UPDATE_HELPER_FAILED', 'UPDATE_HEALTH_FAILED',
    'UPDATE_ROLLED_BACK', 'UPDATE_FAILED', 'UPDATE_BUSY', 'UPDATE_INTERRUPTED', 'UPDATE_CLOSE_FAILED', 'UPDATE_CLOSE_TIMEOUT'];
  return typeof value === 'string' && permitted.includes(value) ? value : 'UPDATE_PREPARATION_FAILED';
}
export function publicJob(value: PublicUpdateJob): PublicUpdateJob {
  const phases: PublicUpdateJob['phase'][] = ['downloading', 'verifying', 'extracting', 'staged', 'draining', 'switching', 'checking', 'committed', 'rolled-back', 'failed'];
  if (!validJobId(value.id) || !stableVersion(value.targetVersion) || !phases.includes(value.phase)) throw updateError('INVALID_JOB', 500);
  return {id: value.id, targetVersion: value.targetVersion, phase: value.phase,
    ...(Number.isSafeInteger(value.downloadedBytes) && value.downloadedBytes! >= 0 ? {downloadedBytes: value.downloadedBytes} : {}),
    ...(Number.isSafeInteger(value.totalBytes) && value.totalBytes! >= 0 ? {totalBytes: value.totalBytes} : {}),
    ...(value.errorCode ? {errorCode: safeErrorCode(value.errorCode)} : {})};
}
