import {Router} from 'express';
import https from 'node:https';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {EventEmitter} from 'node:events';

export interface UpdateInfo {
  currentVersion: string;
  latestVersion?: string;
  releaseUrl?: string;
  available: boolean;
  cachedUntil: number;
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
  return typeof value === 'string' && /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(value);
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
      typeof r.html_url !== 'string' || !/^https:\/\/github\.com\/Eldayia\/ft_next\/releases\/tag\/[^/]+$/.test(r.html_url)) return null;
  const tag = r.tag_name;
  const raw = tag.startsWith('v') ? tag.slice(1) : tag;
  if (!isVersion(raw)) return null;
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
        localCache = {until: now() + TTL, value};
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
const checkUpdate = createUpdateChecker();
export const updateRouter = Router();
updateRouter.get('/', async (_req, res) => { res.json(await checkUpdate()); });
