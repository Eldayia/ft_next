import {mkdir, readFile, stat, writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {gunzipSync, gzipSync} from 'node:zlib';
import path from 'node:path';
import {BUNDLE_MAGIC, requiredApplicationFiles, type Platform, type BundleHeader} from '../scripts/update-bundle.mjs';

export interface ProductionFixtureOptions {version: string; platform: Platform; serviceFingerprint?: string}
// Test data only: no production switch skips completeness validation.
export function productionFixtureFiles({version, platform, serviceFingerprint = 'a'.repeat(64)}: ProductionFixtureOptions): Record<string, string> {
  const files = Object.fromEntries(requiredApplicationFiles(platform).map(name => [name, `// fixture:${name}\n`]));
  files['package.json'] = JSON.stringify({name: 'ft_next', version, type: 'module'});
  files['package-lock.json'] = '{"lockfileVersion":3}';
  files['release.json'] = JSON.stringify({name: 'Ft_Next', version, platform, node: 'v22.23.5',
    updaterProtocol: 1, stateCompatibility: 1, serviceFingerprint});
  files['THIRD-PARTY-LICENSES.json'] = '[]';
  files['dist/index.html'] = '<!doctype html><html><head><script type="module" src="/assets/app.js"></script>' +
    '<link rel="stylesheet" href="/assets/app.css"></head><body><div id="root"></div></body></html>';
  files['dist/assets/app.js'] = '// fixture UI entry\n';
  files['dist/assets/app.css'] = 'body{color:black}';
  return files;
}
export async function writeProductionFixture(root: string, options: ProductionFixtureOptions, {preserveExisting = false} = {}) {
  for (const [relative, value] of Object.entries(productionFixtureFiles(options))) {
    const full = path.join(root, ...relative.split('/'));
    if (preserveExisting) {
      try { await stat(full); continue; }
      catch (error: any) { if (error.code !== 'ENOENT') throw error; }
    }
    await mkdir(path.dirname(full), {recursive: true});
    await writeFile(full, value);
  }
}
// Forge an adversarial archive from a valid one without weakening the producer.
export async function rewriteUpdateBundle(archive: string, change: (files: Map<string, Buffer>) => void) {
  const raw = gunzipSync(await readFile(archive)), size = raw.readUInt32BE(BUNDLE_MAGIC.length);
  const start = BUNDLE_MAGIC.length + 4, header: BundleHeader = JSON.parse(raw.subarray(start, start + size).toString('utf8'));
  const files = new Map<string, Buffer>(), modes = new Map(header.files.map(file => [file.path, file.executable]));
  let offset = start + size;
  for (const file of header.files) {
    files.set(file.path, raw.subarray(offset, offset + file.bytes)); offset += file.bytes;
  }
  change(files);
  const ordered = [...files].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  header.files = ordered.map(([name, bytes]) => ({path: name, bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'), executable: modes.get(name) ?? false}));
  const json = Buffer.from(JSON.stringify(header)), length = Buffer.alloc(4);
  length.writeUInt32BE(json.length);
  await writeFile(archive, gzipSync(Buffer.concat([BUNDLE_MAGIC, length, json, ...ordered.map(([, bytes]) => bytes)])));
}
