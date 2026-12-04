import { createWriteStream } from 'node:fs';
import { access, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { assertPackagingTarget, emitReleaseArtifacts, hashFile, makeReleaseManifest, prepareReleaseStage, stageApplication } from './portable-package-core.mjs';

const exec = promisify(execFile);
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
assertPackagingTarget(process.platform, process.arch);
if (process.platform !== 'win32')
  throw new Error('Le packaging Windows nécessite un hôte Windows x64 natif.');

const pkg = JSON.parse(await readFile(path.join(repo, 'package.json'), 'utf8'));
const version = pkg.version;
const platform = 'win32-x64';
// Never inherit the packager machine's Node version for the shipped runtime.
const release = 'v26.14.0';
makeReleaseManifest(version, release, '0'.repeat(64), platform);
const out = path.resolve(process.env.OUTPUT_DIR || path.join(repo, 'release'));
const archive = `Ft_Next-v${version}-${platform}.zip`;
const official = 'https://nodejs.org/dist';
const nodeDir = `node-${release}-win-x64`;
const nodeZip = `${nodeDir}.zip`;
const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

// npm.cmd cannot be execFile'd directly on Windows. Run npm's JS entry point
// with the packaging Node, without cmd.exe, shell:true, or interpolated commands.
async function findNpmCli() {
  const candidates = [
    path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    process.env.npm_execpath,
  ].filter(candidate => candidate && /npm-cli\.(?:c?js)$/i.test(candidate));
  for (const candidate of candidates) {
    try {
      await access(candidate);
      return candidate;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  throw new Error('npm-cli.js introuvable. Installer Node avec npm pour construire le paquet Windows.');
}
const npmCli = await findNpmCli();
const npm = (args, cwd) => exec(process.execPath, [npmCli, ...args], { cwd, shell: false });
const download = async (url, file) => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Téléchargement impossible (${response.status}): ${url}`);
  await pipeline(response.body, createWriteStream(file));
};

const work = await mkdtemp(path.join(os.tmpdir(), 'ft-next-package-windows-'));
const stage = path.join(work, 'Ft_Next');
try {
  // Rebuild, even when dist/ already exists, before copying the application:
  // Vite empties dist/, so the server bundle is compiled right after it.
  await npm(['run', 'build'], repo);
  await exec(process.execPath, [path.join(repo, 'scripts', 'build-server.mjs')], { cwd: repo, shell: false });
  await download(`${official}/${release}/SHASUMS256.txt`, path.join(work, 'SHASUMS256.txt'));
  await download(`${official}/${release}/${nodeZip}`, path.join(work, nodeZip));
  const sums = await readFile(path.join(work, 'SHASUMS256.txt'), 'utf8');
  const expected = sums.split(/\r?\n/).find(line => line.endsWith(`  ${nodeZip}`))?.split(/\s+/)[0];
  if (!expected || !/^[a-f0-9]{64}$/.test(expected) || expected !== await hashFile(path.join(work, nodeZip)))
    throw new Error('SHA256 du runtime Node invalide (SHASUMS256.txt officiel).');

  // All filesystem paths are positional -File arguments, never PowerShell source.
  const expand = path.join(work, 'expand-runtime.ps1');
  await writeFile(expand, [
    'param([string]$Archive, [string]$Destination)',
    '$ErrorActionPreference = "Stop"',
    'Add-Type -AssemblyName System.IO.Compression.FileSystem',
    '[System.IO.Compression.ZipFile]::ExtractToDirectory($Archive, $Destination)',
  ].join('\r\n'));
  const extracted = path.join(work, 'extracted');
  await exec(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', expand, path.join(work, nodeZip), extracted], { shell: false });
  await mkdir(path.join(stage, 'runtime'), { recursive: true });
  await copyFile(path.join(extracted, nodeDir, 'node.exe'), path.join(stage, 'runtime', 'node.exe'));
  await copyFile(path.join(extracted, nodeDir, 'LICENSE'), path.join(stage, 'runtime', 'LICENSE'));
  await stageApplication(repo, stage);
  await access(path.join(stage, 'launch.cmd'));
  await npm(['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], stage);
  const serviceFingerprint = await prepareReleaseStage({
    stage, version, platform, nodeVersion: release, nodeArchiveSha256: expected,
  });
  const node = path.join(stage, 'runtime', 'node.exe');
  const { stdout } = await exec(node, ['--version'], { cwd: stage, shell: false });
  if (stdout.trim() !== release) throw new Error('Version du runtime embarqué incohérente.');
  // The compiled server must parse under the embedded runtime, without any loader.
  await exec(node, ['--check', path.join(stage, 'dist', 'server', 'index.js')], {
    cwd: stage, shell: false, env: { ...process.env, PATH: '', NODE_PATH: '', NODE_OPTIONS: '' },
  });
  const smoke = path.join(work, 'runtime-smoke.ts');
  await writeFile(smoke, 'enum Value { answer = 42 }; if (Value.answer !== 42) throw new Error("tsx smoke");\n');
  await exec(node, ['--import', pathToFileURL(path.join(stage, 'node_modules', 'tsx', 'dist', 'loader.mjs')).href, smoke], {
    cwd: stage, shell: false, env: { ...process.env, PATH: '', NODE_PATH: '', NODE_OPTIONS: '' },
  });

  const compress = path.join(work, 'compress-package.ps1');
  await writeFile(compress, [
    'param([string]$Source, [string]$Archive)',
    '$ErrorActionPreference = "Stop"',
    'Add-Type -AssemblyName System.IO.Compression.FileSystem',
    // Include the Ft_Next root and hidden files; Compress-Archive skips hidden files.
    '[System.IO.Compression.ZipFile]::CreateFromDirectory($Source, $Archive, [System.IO.Compression.CompressionLevel]::Optimal, $true)',
  ].join('\r\n'));
  const metadata = await emitReleaseArtifacts({
    stage, work, out, version, platform, nodeVersion: release, serviceFingerprint, portableFilename: archive,
    buildPortable: archiveFile => exec(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', compress, stage, archiveFile], { shell: false }),
  });
  console.log(`Archive créée : ${path.join(out, archive)}\nSHA256 ${metadata.portable.sha256}\nBundle : ${metadata.artifact.filename}`);
} finally {
  await rm(work, { recursive: true, force: true });
}
