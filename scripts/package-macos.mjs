import { createWriteStream } from 'node:fs';
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolveTar } from './portable-archive.mjs';
import { assertPackagingTarget, emitReleaseArtifacts, hashFile, makeReleaseManifest, prepareReleaseStage, stageApplication } from './portable-package-core.mjs';

const exec = promisify(execFile);
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
assertPackagingTarget(process.platform, process.arch);
if (process.platform !== 'darwin' || process.arch !== 'arm64')
  throw new Error('Le packaging macOS nécessite un hôte macOS Apple Silicon (arm64) natif.');
const pkg = JSON.parse(await readFile(path.join(repo, 'package.json'), 'utf8'));
const version = pkg.version;
const platform = 'darwin-arm64';
const out = path.resolve(process.env.OUTPUT_DIR || path.join(repo, 'release'));
const archive = `Ft_Next-v${version}-${platform}.tar.gz`;
const official = 'https://nodejs.org/dist';
// Pin a maintained LTS release; never inherit the packager machine's Node.
// Official macOS binaries are signed and notarized by the Node.js project.
const release = 'v22.23.5';
makeReleaseManifest(version, release, '0'.repeat(64), platform);
// Resolved through PATH (never a hard-coded absolute tar path) before any network
// access, scratch directory or output; bsdtar keeps --no-mac-metadata below.
const tar = await resolveTar();
const download = async (url, file) => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Téléchargement impossible (${response.status}): ${url}`);
  await pipeline(response.body, createWriteStream(file));
};
// bsdtar would otherwise add AppleDouble "._*" entries for extended attributes.
const tarEnv = { ...process.env, COPYFILE_DISABLE: '1' };
// macOS tmpdir lives under /var -> /private/var: the staging checks refuse
// any linked ancestor, so work from the resolved location.
const work = await mkdtemp(path.join(await realpath(os.tmpdir()), 'ft-next-package-macos-'));
const stage = path.join(work, 'Ft_Next');
try {
  // Packaging always rebuilds the UI and the server bundle; never silently ship a
  // stale or absent dist/ (Vite empties it, so the server bundle comes last).
  await exec('npm', ['run', 'build'], { cwd: repo });
  await exec(process.execPath, [path.join(repo, 'scripts', 'build-server.mjs')], { cwd: repo });
  const nodeDir = `node-${release}-${platform}`;
  const tarball = `${nodeDir}.tar.gz`;
  await download(`${official}/${release}/SHASUMS256.txt`, path.join(work, 'SHASUMS256.txt'));
  await download(`${official}/${release}/${tarball}`, path.join(work, tarball));
  const sums = await readFile(path.join(work, 'SHASUMS256.txt'), 'utf8');
  const expected = sums.split(/\r?\n/).find(line => line.endsWith(`  ${tarball}`))?.split(/\s+/)[0];
  if (!expected || !/^[a-f0-9]{64}$/.test(expected) || expected !== await hashFile(path.join(work, tarball)))
    throw new Error('SHA256 du runtime Node invalide (SHASUMS256.txt officiel).');
  await mkdir(path.join(stage, 'runtime'), { recursive: true });
  // Do not extract npm, its links, or any other files from the official runtime.
  await exec(tar, ['-xzf', path.join(work, tarball), '-C', path.join(stage, 'runtime'), '--strip-components=1',
    `${nodeDir}/bin/node`, `${nodeDir}/LICENSE`], { env: tarEnv });
  await chmod(path.join(stage, 'runtime', 'bin', 'node'), 0o755);
  await stageApplication(repo, stage);
  await exec('npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: stage });
  const serviceFingerprint = await prepareReleaseStage({
    stage, version, platform, nodeVersion: release, nodeArchiveSha256: expected,
  });
  const node = path.join(stage, 'runtime', 'bin', 'node');
  const { stdout } = await exec(node, ['--version'], { cwd: stage });
  if (stdout.trim() !== release) throw new Error('Version du runtime embarqué incohérente.');
  // The compiled server must parse under the embedded runtime, without any loader.
  await exec(node, ['--check', path.join(stage, 'dist', 'server', 'index.js')], {
    cwd: stage, env: { ...process.env, PATH: '', NODE_PATH: '', NODE_OPTIONS: '' },
  });
  // tsx spawns the native esbuild binary installed for this host (darwin-arm64).
  const smoke = path.join(work, 'runtime-smoke.ts');
  await writeFile(smoke, 'enum Value { answer = 42 }; if (Value.answer !== 42) throw new Error("tsx smoke");\n');
  await exec(node, ['--import', pathToFileURL(path.join(stage, 'node_modules', 'tsx', 'dist', 'loader.mjs')).href, smoke], {
    cwd: stage, env: { ...process.env, PATH: '', NODE_PATH: '', NODE_OPTIONS: '' },
  });
  const metadata = await emitReleaseArtifacts({
    stage, work, out, version, platform, nodeVersion: release, serviceFingerprint, portableFilename: archive,
    buildPortable: destination => exec(tar, ['--no-mac-metadata', '-czf', destination, '-C', work, 'Ft_Next'], { env: tarEnv }),
  });
  console.log(`Archive créée : ${path.join(out, archive)}\nSHA256 ${metadata.portable.sha256}\nBundle : ${metadata.artifact.filename}`);
} finally {
  await rm(work, { recursive: true, force: true });
}
