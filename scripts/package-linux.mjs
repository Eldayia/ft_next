import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertPackagingTarget, makeReleaseManifest, stageApplication } from './portable-package-core.mjs';

const exec = promisify(execFile);
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
assertPackagingTarget(process.platform, process.arch);
const pkg = JSON.parse(await readFile(path.join(repo, 'package.json'), 'utf8'));
const version = pkg.version;
const arch = 'linux-x64';
const work = await mkdtemp(path.join(os.tmpdir(), 'ft-next-package-'));
const stage = path.join(work, 'Ft_Next');
const out = path.resolve(process.env.OUTPUT_DIR || path.join(repo, 'release'));
const archive = `Ft_Next-v${version}-${arch}.tar.gz`;
const official = 'https://nodejs.org/dist';
// Pin a maintained LTS release; never inherit the packager machine's Node.
const release = 'v22.23.5';
const hash = async file => createHash('sha256').update(await readFile(file)).digest('hex');
const download = async (url, file) => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Téléchargement impossible (${response.status}): ${url}`);
  await pipeline(response.body, createWriteStream(file));
};
async function collectLicenses(directory, target, result = []) {
  for (const item of await readdir(directory, { withFileTypes: true })) {
    if (item.name === '.bin') continue;
    const full = path.join(directory, item.name);
    if (!item.isDirectory()) continue;
    if (item.name.startsWith('@') || item.name === 'node_modules') {
      await collectLicenses(full, target, result);
      continue;
    }
    const packageFile = path.join(full, 'package.json');
    try {
      const metadata = JSON.parse(await readFile(packageFile, 'utf8'));
      const licenseFiles = (await readdir(full)).filter(name => /^(license|copying|notice)(\.|$)/i.test(name));
      const relative = path.relative(path.join(target, 'node_modules'), full);
      const saved = [];
      for (const name of licenseFiles) {
        const destination = path.join(target, 'THIRD-PARTY-LICENSES', relative.replaceAll(path.sep, '__'), name);
        await mkdir(path.dirname(destination), { recursive: true });
        await copyFile(path.join(full, name), destination);
        saved.push(path.relative(target, destination));
      }
      result.push({ name: metadata.name, version: metadata.version, license: metadata.license ?? null, licenseFiles: saved });
    } catch {}
    try {
      await collectLicenses(path.join(full, 'node_modules'), target, result);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  return result;
}

try {
  // Packaging always rebuilds the UI; never silently ship a stale or absent dist/.
  await exec('npm', ['run', 'build'], { cwd: repo });
  const nodeDir = `node-${release}-${arch}`;
  const tarball = `${nodeDir}.tar.xz`;
  await download(`${official}/${release}/SHASUMS256.txt`, path.join(work, 'SHASUMS256.txt'));
  await download(`${official}/${release}/${tarball}`, path.join(work, tarball));
  const sums = await readFile(path.join(work, 'SHASUMS256.txt'), 'utf8');
  const expected = sums.split('\n').find(line => line.endsWith(`  ${tarball}`))?.split(/\s+/)[0];
  if (!expected || expected !== await hash(path.join(work, tarball))) throw new Error('SHA256 du runtime Node invalide (SHASUMS256.txt officiel).');
  await mkdir(stage, { recursive: true });
  await mkdir(path.join(stage, 'runtime'), { recursive: true });
  await exec('tar', ['-xJf', path.join(work, tarball), '-C', path.join(stage, 'runtime'), '--strip-components=1', nodeDir]);
  await stageApplication(repo, stage);
  await exec('npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: stage });
  const licenses = await collectLicenses(path.join(stage, 'node_modules'), stage);
  await writeFile(path.join(stage, 'THIRD-PARTY-LICENSES.json'), JSON.stringify(licenses, null, 2) + '\n');
  await copyFile(path.join(stage, 'runtime', 'LICENSE'), path.join(stage, 'NODE-LICENSE'));
  await writeFile(path.join(stage, 'release.json'), JSON.stringify(
    makeReleaseManifest(version, release, expected), null, 2,
  ) + '\n');
  await mkdir(out, { recursive: true });
  await exec('tar', ['-czf', path.join(out, archive), '-C', work, 'Ft_Next']);
  const archiveHash = await hash(path.join(out, archive));
  await writeFile(path.join(out, 'SHA256SUMS'), `${archiveHash}  ${archive}\n`);
  console.log(`Archive créée : ${path.join(out, archive)}\nSHA256 ${archiveHash}`);
} finally {
  await rm(work, { recursive: true, force: true });
}
