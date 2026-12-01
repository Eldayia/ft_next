import {createReadStream, constants} from 'node:fs';
import {lstat, mkdir, open, readFile, readdir, rm} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createGzip, createGunzip} from 'node:zlib';
import {Readable, Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import path from 'node:path';

export const BUNDLE_MAGIC = Buffer.from('FTNEXT-UPD1\n', 'ascii');
export const BUNDLE_LIMITS = Object.freeze({
  header: 16 * 1024 * 1024, files: 50_000, file: 512 * 1024 * 1024,
  expanded: 2 * 1024 * 1024 * 1024, compressed: 512 * 1024 * 1024,
});
export const MANAGED_PATHS = Object.freeze([
  'src', 'content', 'public', 'dist', 'node_modules', 'scripts', 'runtime',
  'package.json', 'package-lock.json', 'vite.config.ts', 'index.html', 'release.json',
  'THIRD-PARTY-LICENSES', 'THIRD-PARTY-LICENSES.json', 'NODE-LICENSE',
]);
// Fingerprint scheme 1 (legacy): the exact list every updater up to the
// transition release requires. Never remove an entry: old updaters apply this
// release with their own copy of this list.
const LEGACY_APPLICATION_FILES = Object.freeze([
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
]);
// The compiled production runtime: the server bundle and the plain-MJS scripts
// it imports or the supervisor runs beside it. Shipped since the transition
// release for both fingerprint schemes.
export const COMPILED_RUNTIME_FILES = Object.freeze([
  'dist/server/index.js', 'scripts/runtime-services.mjs', 'scripts/migrate-postgres.mjs', 'scripts/sqlite-schema.mjs',
]);
// Fingerprint scheme 2: a release that dropped the legacy sources and loader.
// Only the updater kernel, the compiled runtime layout and the runner assets
// stay fixed; its service contract is the release's own explicit `serviceFiles`.
const COMPILED_APPLICATION_FILES = Object.freeze([
  'package.json', 'package-lock.json', 'release.json',
  'dist/index.html', 'scripts/Containerfile.runner', 'scripts/seccomp-runner.json',
  'scripts/supervisor.mjs', 'scripts/update-core.mjs', 'scripts/update-helper.mjs',
  'scripts/update-bundle.mjs', 'scripts/podman-target.mjs',
  'runtime/LICENSE', 'NODE-LICENSE', 'THIRD-PARTY-LICENSES.json',
  ...COMPILED_RUNTIME_FILES,
]);
const SERVICE_FILE_LIMIT = 4 * 1024 * 1024, SERVICE_FILES_LIMIT = 64;
export function requiredApplicationFiles(platform, fingerprintScheme = 1) {
  assertPlatform(platform);
  const files = fingerprintScheme === 1 ? [...LEGACY_APPLICATION_FILES, ...COMPILED_RUNTIME_FILES]
    : fingerprintScheme === 2 ? COMPILED_APPLICATION_FILES : null;
  if (!files) throw new Error('INCOMPATIBLE_RELEASE');
  return [...files, platform === 'win32-x64' ? 'runtime/node.exe' : 'runtime/bin/node'];
}
// Releases without a scheme field are legacy (1). Any other value, or a legacy
// release declaring a serviceFiles list, is not a layout this updater knows.
export function releaseFingerprintScheme(release) {
  const scheme = release?.fingerprintScheme === undefined ? 1 : release.fingerprintScheme;
  if ((scheme !== 1 && scheme !== 2) || (scheme === 1) !== (release?.serviceFiles === undefined))
    throw new Error('INCOMPATIBLE_RELEASE');
  return scheme;
}
// Scheme 2 service files: a canonical (sorted, unique) list of managed bundle
// paths, so one fingerprint identifies exactly one list.
export function declaredServiceFiles(release) {
  const files = release?.serviceFiles;
  if (!Array.isArray(files) || !files.length || files.length > SERVICE_FILES_LIMIT)
    throw new Error('INVALID_SERVICE_FILES');
  let previous = '';
  for (const name of files) {
    validateBundlePath(name);
    if (name <= previous) throw new Error('INVALID_SERVICE_FILES');
    previous = name;
  }
  return [...files];
}
const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
export function assertVersion(version) {
  if (typeof version !== 'string' || !VERSION.test(version) || version.split('.').some(n => !Number.isSafeInteger(Number(n))))
    throw new Error('INVALID_VERSION');
}
export function assertPlatform(platform) {
  if (!['linux-x64', 'win32-x64', 'darwin-arm64'].includes(platform)) throw new Error('UNSUPPORTED_PLATFORM');
}
export function validateBundlePath(value) {
  if (typeof value !== 'string' || !value || Buffer.byteLength(value) > 1024 ||
      /[\\:\x00-\x1f\x7f]/.test(value) || value.normalize('NFC') !== value)
    throw new Error('UNSAFE_BUNDLE_PATH');
  const parts = value.split('/');
  if (parts.some(p => !p || p === '.' || p === '..' || /[. ]$/.test(p) ||
      /[<>"|?*]/.test(p) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p) ||
      /[\u0080-\u009f]/.test(p))) throw new Error('UNSAFE_BUNDLE_PATH');
  if (!MANAGED_PATHS.includes(parts[0]) || parts.some(p => p === '.local' || p === '.git') ||
      parts.some((p, i) => p === '.bin' && parts[i - 1] === 'node_modules'))
    throw new Error('UNMANAGED_BUNDLE_PATH');
  return value;
}
export async function assertDirectoryTree(directory) {
  const absolute = path.resolve(directory);
  const parsed = path.parse(absolute);
  let current = parsed.root;
  for (const segment of absolute.slice(parsed.root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, segment);
    const stat = await lstat(current);
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('UNSAFE_DIRECTORY');
  }
}
async function regularFile(file) {
  const stat = await lstat(file);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('NON_REGULAR_FILE');
  return stat;
}
async function requiredFile(root, relative, maximum = BUNDLE_LIMITS.file) {
  validateBundlePath(relative);
  const full = path.join(root, ...relative.split('/'));
  let stat;
  try {
    await assertDirectoryTree(path.dirname(full));
    stat = await regularFile(full);
  }
  catch (error) {
    if (error.code === 'ENOENT') throw new Error(`INCOMPLETE_UPDATE:${relative}`);
    throw error;
  }
  if (!stat.size || stat.size > maximum) throw new Error(`INVALID_APPLICATION_FILE:${relative}`);
  return full;
}
async function readMetadata(root, relative) {
  return JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(await readFile(await requiredFile(root, relative, 256 * 1024))));
}
export async function assertCompleteUpdateTree(root, expected) {
  assertVersion(expected.version); assertPlatform(expected.platform);
  await assertDirectoryTree(root);
  // release.json declares the layout; its completeness is checked again below.
  const release = await readMetadata(root, 'release.json'), fingerprintScheme = releaseFingerprintScheme(release);
  if (expected.fingerprintScheme !== undefined && expected.fingerprintScheme !== fingerprintScheme)
    throw new Error('APPLICATION_IDENTITY_MISMATCH');
  for (const relative of requiredApplicationFiles(expected.platform, fingerprintScheme)) await requiredFile(root, relative);
  for (const relative of fingerprintScheme === 2 ? declaredServiceFiles(release) : [])
    await requiredFile(root, relative, SERVICE_FILE_LIMIT);
  const pkg = await readMetadata(root, 'package.json');
  if (release.name !== 'Ft_Next' || release.version !== expected.version || release.platform !== expected.platform ||
      release.updaterProtocol !== 1 || release.stateCompatibility !== 1 ||
      !/^[a-f0-9]{64}$/.test(release.serviceFingerprint ?? '') ||
      !/^v\d+\.\d+\.\d+$/.test(release.node ?? '') || pkg.name !== 'ft_next' || pkg.version !== expected.version)
    throw new Error('APPLICATION_IDENTITY_MISMATCH');
  const html = new TextDecoder('utf-8', {fatal: true})
    .decode(await readFile(await requiredFile(root, 'dist/index.html', 1024 * 1024)));
  // HTML comments cannot provide an executable entry. An unclosed comment
  // consumes the rest of this controlled Vite document (fail closed).
  const activeHtml = html.replace(/<!--[\s\S]*?(?:-->|$)/g, ' ');
  // Vite produces static script/link references. Validate every local src/href,
  // not merely the existence of dist/, and require an actual JS entry point.
  // This deliberately is not a JavaScript/CSS dependency-graph interpreter.
  const reference = /\b(?:src|href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;
  let script = false;
  for (const tag of activeHtml.match(/<[a-z][^>]*>/gi) ?? []) {
    reference.lastIndex = 0;
    for (const match of tag.matchAll(reference)) {
      const raw = match[1] ?? match[2] ?? match[3];
      if (!raw || raw.startsWith('#')) continue;
      if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(raw) || raw.includes('&'))
        throw new Error('UNSUPPORTED_UI_REFERENCE');
      const url = new URL(raw, 'https://ft-next.invalid/');
      const relative = `dist/${decodeURIComponent(url.pathname).slice(1)}`;
      await requiredFile(root, relative);
      if (/^<script\b/i.test(tag) && /\bsrc\s*=/i.test(match[0]) && /\.(?:m?js)$/.test(url.pathname)) script = true;
    }
  }
  if (!script) throw new Error('MISSING_UI_ENTRY');
}
async function hashFile(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
// Bundles without a scheme field are legacy (1), like release.json.
const bundleHeaderScheme = header => header.fingerprintScheme === undefined ? 1 : header.fingerprintScheme;
function validateHeader(header, expected) {
  if (!header || header.schema !== 1 || !Array.isArray(header.files)) throw new Error('INVALID_BUNDLE_HEADER');
  assertVersion(header.version); assertPlatform(header.platform);
  if (header.version !== expected.version || header.platform !== expected.platform) throw new Error('BUNDLE_TARGET_MISMATCH');
  // A scheme 2 bundle declares it before extraction so completeness is still
  // checked against the right layout before any file is written.
  const fingerprintScheme = bundleHeaderScheme(header);
  if (fingerprintScheme !== 1 && fingerprintScheme !== 2) throw new Error('INCOMPATIBLE_RELEASE');
  if (!header.files.length || header.files.length > BUNDLE_LIMITS.files) throw new Error('BUNDLE_FILE_LIMIT');
  let bytes = 0, previous = '';
  // Record directories too: Foo/a and foo/b collide on Windows even if file names differ.
  const spelling = new Map(), files = new Set();
  for (const file of header.files) {
    if (!file || typeof file !== 'object') throw new Error('INVALID_BUNDLE_ENTRY');
    validateBundlePath(file.path);
    if (file.path <= previous) throw new Error('BUNDLE_ENTRY_ORDER');
    previous = file.path;
    if (!Number.isSafeInteger(file.bytes) || file.bytes < 0 || file.bytes > BUNDLE_LIMITS.file ||
        typeof file.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(file.sha256) ||
        typeof file.executable !== 'boolean') throw new Error('INVALID_BUNDLE_ENTRY');
    const parts = file.path.split('/');
    for (let i = 1; i <= parts.length; i++) {
      const component = parts.slice(0, i).join('/'), key = component.toLowerCase();
      if (spelling.has(key) && spelling.get(key) !== component) throw new Error('BUNDLE_PATH_COLLISION');
      spelling.set(key, component);
      if (i < parts.length && files.has(key)) throw new Error('BUNDLE_PATH_COLLISION');
      if (i === parts.length) files.add(key);
    }
    bytes += file.bytes;
    if (bytes > BUNDLE_LIMITS.expanded) throw new Error('BUNDLE_SIZE_LIMIT');
  }
  const indexed = new Map(header.files.map(file => [file.path, file.bytes]));
  for (const relative of requiredApplicationFiles(expected.platform, fingerprintScheme))
    if (!indexed.has(relative) || indexed.get(relative) === 0) throw new Error(`INCOMPLETE_UPDATE:${relative}`);
  return bytes;
}
export async function createUpdateBundle({sourceRoot, destination, version, platform}) {
  assertVersion(version); assertPlatform(platform);
  await assertDirectoryTree(sourceRoot);
  const files = [];
  async function visit(relative) {
    validateBundlePath(relative);
    const full = path.join(sourceRoot, ...relative.split('/')), stat = await lstat(full);
    if (stat.isSymbolicLink()) throw new Error('BUNDLE_LINK_FORBIDDEN');
    if (stat.isDirectory()) {
      for (const name of (await readdir(full)).sort()) {
        if (name === '.bin' && path.basename(full) === 'node_modules') continue;
        await visit(`${relative}/${name}`);
      }
    } else {
      if (!stat.isFile()) throw new Error('NON_REGULAR_FILE');
      files.push({path: relative, bytes: stat.size, sha256: await hashFile(full),
        executable: Boolean(stat.mode & 0o111) || relative === 'runtime/bin/node'});
    }
  }
  for (const name of MANAGED_PATHS) {
    if (name === 'runtime') {
      // Do not ship npm/corepack, their symlinks, or the packager's runtime tools.
      for (const relative of [platform === 'win32-x64' ? 'runtime/node.exe' : 'runtime/bin/node', 'runtime/LICENSE'])
        await visit(relative);
    } else {
      try { await lstat(path.join(sourceRoot, name)); }
      catch (error) { if (error.code === 'ENOENT') continue; throw error; }
      await visit(name);
    }
  }
  files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const fingerprintScheme = releaseFingerprintScheme(await readMetadata(sourceRoot, 'release.json'));
  // Legacy bundles keep their exact historical header; only scheme 2 declares itself.
  const header = {schema: 1, version, platform, ...(fingerprintScheme === 2 ? {fingerprintScheme} : {}), files};
  const expandedBytes = validateHeader(header, {version, platform});
  await assertCompleteUpdateTree(sourceRoot, {version, platform, fingerprintScheme});
  const json = Buffer.from(JSON.stringify(header));
  if (json.length > BUNDLE_LIMITS.header) throw new Error('BUNDLE_HEADER_LIMIT');
  const length = Buffer.alloc(4); length.writeUInt32BE(json.length);
  async function* payload() {
    yield BUNDLE_MAGIC; yield length; yield json;
    for (const file of files) {
      const hash = createHash('sha256'); let bytes = 0;
      const full = path.join(sourceRoot, ...file.path.split('/'));
      await regularFile(full);
      for await (const chunk of createReadStream(full)) {
        bytes += chunk.length;
        if (bytes > file.bytes) throw new Error('SOURCE_CHANGED');
        hash.update(chunk); yield chunk;
      }
      if (bytes !== file.bytes || hash.digest('hex') !== file.sha256) throw new Error('SOURCE_CHANGED');
    }
  }
  let bytes = 0, created = false;
  const hash = createHash('sha256');
  const meter = new Transform({transform(chunk, _encoding, callback) {
    bytes += chunk.length;
    if (bytes > BUNDLE_LIMITS.compressed) return callback(new Error('BUNDLE_COMPRESSED_LIMIT'));
    hash.update(chunk); callback(null, chunk);
  }});
  // Exclusive creation: never truncate an existing artifact, including on failure.
  const output = await open(destination, 'wx', 0o600); created = true;
  try {
    await pipeline(Readable.from(payload()), createGzip(), meter, output.createWriteStream());
    return {bytes, sha256: hash.digest('hex'), expandedBytes, entries: files.length};
  } catch (error) {
    if (created) await rm(destination, {force: true});
    throw error;
  }
}
class ByteReader {
  constructor(stream) { this.iterator = stream[Symbol.asyncIterator](); this.chunk = Buffer.alloc(0); this.offset = 0; }
  async take(maximum) {
    while (this.offset === this.chunk.length) {
      const next = await this.iterator.next();
      if (next.done) return null;
      this.chunk = next.value; this.offset = 0;
    }
    const result = this.chunk.subarray(this.offset, Math.min(this.chunk.length, this.offset + maximum));
    this.offset += result.length; return result;
  }
  async exact(length) {
    const result = Buffer.alloc(length); let offset = 0;
    while (offset < length) {
      const chunk = await this.take(length - offset);
      if (!chunk) throw new Error('TRUNCATED_BUNDLE');
      chunk.copy(result, offset); offset += chunk.length;
    }
    return result;
  }
}
export async function extractUpdateBundle({archive, stageRoot, expected}) {
  assertVersion(expected.version); assertPlatform(expected.platform);
  await assertDirectoryTree(path.dirname(stageRoot));
  const stat = await regularFile(archive);
  if (stat.size > BUNDLE_LIMITS.compressed) throw new Error('BUNDLE_COMPRESSED_LIMIT');
  const input = createReadStream(archive), gunzip = createGunzip();
  let total = 0, created = false;
  const meter = new Transform({transform(chunk, _encoding, callback) {
    total += chunk.length;
    if (total > BUNDLE_LIMITS.expanded + BUNDLE_LIMITS.header + BUNDLE_MAGIC.length + 4)
      return callback(new Error('BUNDLE_SIZE_LIMIT'));
    callback(null, chunk);
  }});
  // Always observe the pipeline rejection, even when parsing fails before EOF.
  const pumping = pipeline(input, gunzip, meter).catch(error => { throw error; });
  pumping.catch(() => {});
  const reader = new ByteReader(meter);
  try {
    if (!(await reader.exact(BUNDLE_MAGIC.length)).equals(BUNDLE_MAGIC)) throw new Error('INVALID_BUNDLE_MAGIC');
    const length = (await reader.exact(4)).readUInt32BE();
    if (!length || length > BUNDLE_LIMITS.header) throw new Error('BUNDLE_HEADER_LIMIT');
    const raw = await reader.exact(length);
    const text = new TextDecoder('utf-8', {fatal: true}).decode(raw);
    const header = JSON.parse(text);
    const expandedBytes = validateHeader(header, expected);
    await mkdir(stageRoot, {mode: 0o700}); created = true;
    for (const file of header.files) {
      const destination = path.join(stageRoot, ...file.path.split('/'));
      await mkdir(path.dirname(destination), {recursive: true, mode: 0o755});
      await assertDirectoryTree(path.dirname(destination));
      const handle = await open(destination, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL |
        (constants.O_NOFOLLOW ?? 0), 0o600);
      const hash = createHash('sha256'); let remaining = file.bytes;
      try {
        while (remaining) {
          const chunk = await reader.take(Math.min(remaining, 64 * 1024));
          if (!chunk) throw new Error('TRUNCATED_BUNDLE');
          hash.update(chunk); remaining -= chunk.length;
          let offset = 0;
          while (offset < chunk.length) {
            const result = await handle.write(chunk, offset, chunk.length - offset);
            if (!result.bytesWritten) throw new Error('BUNDLE_WRITE_FAILED');
            offset += result.bytesWritten;
          }
        }
        if (hash.digest('hex') !== file.sha256) throw new Error('BUNDLE_FILE_HASH_MISMATCH');
        await handle.chmod(file.executable ? 0o755 : 0o644);
        await handle.sync();
      } finally { await handle.close(); }
    }
    if (await reader.take(1)) throw new Error('TRAILING_BUNDLE_DATA');
    await pumping;
    // The header's declared layout must be the one release.json describes.
    await assertCompleteUpdateTree(stageRoot, {...expected, fingerprintScheme: bundleHeaderScheme(header)});
    return {version: header.version, platform: header.platform, expandedBytes, entries: header.files.length};
  } catch (error) {
    input.destroy(); gunzip.destroy(); meter.destroy();
    await pumping.catch(() => {});
    if (created) await rm(stageRoot, {recursive: true, force: true});
    throw error;
  }
}
