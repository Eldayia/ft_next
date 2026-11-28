import express, {Router, type Request, type RequestHandler} from 'express';
import https from 'node:https';
import {randomBytes, timingSafeEqual} from 'node:crypto';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {EventEmitter} from 'node:events';
import {createUpdateService, stableVersion, validJobId, type UpdateService} from './update-service.js';
import {trackHandler} from './lifecycle.js';

export interface UpdateInfo {
  currentVersion: string;
  latestVersion?: string;
  releaseUrl?: string;
  available: boolean;
  cachedUntil: number;
  supported?: boolean;
  unsupportedReason?: string;
  offerId?: string;
}
type Release = {tag: string; url: string} | null;
type RequestRelease = (timeoutMs: number) => Promise<Release>;
const TTL = 24 * 60 * 60 * 1000;
const MAX_BYTES = 64 * 1024;
const RELEASE_API = 'https://api.github.com/repos/Eldayia/ft_next/releases/latest';
const RELEASE_BASE = 'https://github.com/Eldayia/ft_next/releases/tag/';
export function currentVersion(): string {
  try {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
    const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
    return typeof pkg.version === 'string' && isVersion(pkg.version) ? pkg.version : '0.1.0';
  } catch { return '0.1.0'; }
}
export function isVersion(value: unknown): value is string {
  return stableVersion(value);
}
export function compareVersions(a: string, b: string): number {
  const aa = a.split('.').map(Number), bb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (aa[i] !== bb[i]) return aa[i] < bb[i] ? -1 : 1;
  return 0;
}
export function parseRelease(json: unknown): Release {
  if (!json || typeof json !== 'object') return null;
  const r = json as Record<string, unknown>;
  if (r.draft === true || r.prerelease === true || typeof r.tag_name !== 'string' ||
      typeof r.html_url !== 'string') return null;
  const tag = r.tag_name;
  const raw = tag.startsWith('v') ? tag.slice(1) : tag;
  if (!isVersion(raw) || r.html_url !== `${RELEASE_BASE}${tag}`) return null;
  return {tag: raw, url: `${RELEASE_BASE}${encodeURIComponent(tag)}`};
}
export interface UpdateResponse extends EventEmitter {
  statusCode?: number;
  resume(): void;
}
export interface UpdateRequest extends EventEmitter {
  destroy(): void;
}
export type UpdateTransport = (url: string, headers: Record<string, string>, onResponse: (response: UpdateResponse) => void) => UpdateRequest;
const defaultTransport: UpdateTransport = (url, headers, onResponse) => https.get(url, {headers}, onResponse) as UpdateRequest;
export function createReleaseFetcher(transport: UpdateTransport = defaultTransport) {
 return (timeoutMs: number): Promise<Release> => {
  return new Promise(resolve => {
    let settled = false, req: UpdateRequest;
    const finish = (value: Release) => { if (settled) return; settled = true; clearTimeout(timer); resolve(value); };
    const timer = setTimeout(() => { req?.destroy(); finish(null); }, timeoutMs);
    req = transport(RELEASE_API, {'User-Agent': 'Ft_Next', Accept: 'application/vnd.github+json'}, res => {
      if (res.statusCode !== 200) { res.resume(); finish(null); return; }
      let data = '', tooLarge = false;
      res.on('data', (chunk: Buffer) => {
        if (tooLarge) return;
        data += chunk.toString('utf8');
        if (Buffer.byteLength(data) > MAX_BYTES) { tooLarge = true; req.destroy(); finish(null); }
      });
      res.on('end', () => { if (!tooLarge) { try { finish(parseRelease(JSON.parse(data))); } catch { finish(null); } } });
      res.on('error', () => finish(null));
    });
    req.on('error', () => finish(null));
  });
 };
}
const httpsRelease = createReleaseFetcher();

export function createUpdateChecker(options: {request?: RequestRelease; now?: () => number; enabled?: () => boolean} = {}) {
  const now = options.now ?? Date.now;
  const request = options.request ?? httpsRelease;
  const enabled = options.enabled ?? (() => process.env.FT_NEXT_UPDATE_CHECK !== '0');
  let localCache: {until: number; value: Release} | null = null;
  let inFlight: Promise<Release> | null = null;
  return async (version = currentVersion()): Promise<UpdateInfo> => {
    if (!enabled()) return {currentVersion: version, available: false, cachedUntil: 0};
    if (localCache && localCache.until > now()) return format(version, localCache.value, localCache.until);
    if (!inFlight) {
      inFlight = request(5000).catch(() => null).then(value => {
        localCache = {until: now() + (value ? TTL : 60_000), value};
        return value;
      }).finally(() => { inFlight = null; });
    }
    const release = await inFlight;
    return format(version, release, localCache?.until ?? now());
  };
}
function format(version: string, release: Release, until: number): UpdateInfo {
  return {currentVersion: version, ...(release ? {latestVersion: release.tag, releaseUrl: release.url} : {}),
    available: !!release && isVersion(version) && compareVersions(release.tag, version) > 0, cachedUntil: until};
}
export function createUpdateRouter(options: {service?: UpdateService; port?: number; apply?: (jobId: string) => Promise<void>} = {}) {
  const router = Router(), token = randomBytes(32).toString('hex');
  const service = options.service ?? createUpdateService({
    root: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), version: currentVersion(),
    notification: createUpdateChecker(),
    apply: options.apply ?? (async () => { throw Object.assign(new Error('UNSUPPORTED_INSTALLATION'), {code: 'UNSUPPORTED_INSTALLATION', status: 409}); }),
  });
  router.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
  const local: RequestHandler = (req, res, next) => {
    const port = options.port ?? req.socket.localPort;
    const host = req.headers.host, origin = req.headers.origin;
    if (!port || ![`127.0.0.1:${port}`, `localhost:${port}`].includes(host ?? '') ||
        req.headers['sec-fetch-site'] === 'cross-site' ||
        (origin !== undefined && origin !== `http://${host}`) ||
        (req.method === 'POST' && origin !== `http://${host}`)) {
      res.status(403).json({error: 'UPDATE_ORIGIN_DENIED'}); return;
    }
    next();
  };
  const capability: RequestHandler = (req, res, next) => {
    const supplied = req.headers['x-ft-next-update-token'];
    // Equal fixed lengths before timingSafeEqual, including malformed input.
    if (typeof supplied !== 'string' || !/^[a-f0-9]{64}$/.test(supplied) ||
        !timingSafeEqual(Buffer.from(supplied, 'hex'), Buffer.from(token, 'hex'))) {
      res.status(403).json({error: 'UPDATE_TOKEN_DENIED'}); return;
    }
    next();
  };
  const json: RequestHandler = (req, res, next) => {
    if (!req.is('application/json') || (req.headers['content-encoding'] && req.headers['content-encoding'] !== 'identity')) {
      res.status(415).json({error: 'UPDATE_JSON_REQUIRED'}); return;
    }
    next();
  };
  const body = express.raw({type: 'application/json', limit: '2kb', inflate: false});
  const single = (req: Request, key: string, valid: (v: string) => boolean) => {
    // Parse the original JSON, not an object where duplicate keys have already
    // disappeared. Only one exact field is accepted; no paths/URLs/commands.
    if (!Buffer.isBuffer(req.body)) return null;
    const text = req.body.toString('utf8');
    try { JSON.parse(text); } catch { return null; }
    const match = new RegExp(`^\\s*\\{\\s*"${key}"\\s*:\\s*"([a-zA-Z0-9_-]+)"\\s*\\}\\s*$`).exec(text);
    return match && valid(match[1]) ? match[1] : null;
  };
  router.get('/', trackHandler(async (_req, res) => { res.json(await service.status()); }));
  router.get('/control', local, (req, res) => {
    // Browser same-origin GET fetch normally omits Origin. In that case its
    // Fetch Metadata is the explicit local-page proof; never add CORS.
    if (req.headers.origin === undefined && req.headers['sec-fetch-site'] !== 'same-origin') {
      res.status(403).json({error: 'UPDATE_ORIGIN_DENIED'}); return;
    }
    res.json({token});
  });
  router.post('/prepare', local, capability, json, body, trackHandler(async (req, res) => {
    const offerId = single(req, 'offerId', value => /^[a-f0-9]{64}$/.test(value));
    if (!offerId) { res.status(400).json({error: 'INVALID_UPDATE_BODY'}); return; }
    res.status(202).json({jobId: await service.prepare(offerId)});
  }));
  router.get('/jobs/:id', local, trackHandler(async (req, res) => {
    const id = req.params.id;
    if (!validJobId(id)) { res.status(400).json({error: 'INVALID_JOB_ID'}); return; }
    res.json(await service.job(id));
  }));
  router.post('/apply', local, capability, json, body, trackHandler(async (req, res) => {
    const jobId = single(req, 'jobId', validJobId);
    if (!jobId) { res.status(400).json({error: 'INVALID_UPDATE_BODY'}); return; }
    res.status(202).json({jobId: await service.apply(jobId)});
  }));
  router.use((err: any, _req: Request, res: express.Response, _next: express.NextFunction) => {
    const code = typeof err?.code === 'string' && /^[A-Z_]{3,64}$/.test(err.code) ? err.code : 'UPDATE_FAILED';
    const status = Number.isInteger(err?.status) && err.status >= 400 && err.status <= 599 ? err.status : 500;
    res.status(status).json({error: code});
  });
  return router;
}
export const updateRouter = createUpdateRouter();
