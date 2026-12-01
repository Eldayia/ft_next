import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { assertPackagingTarget, makeReleaseManifest, stageApplication } from '../scripts/portable-package-core.mjs';

const repo = fileURLToPath(new URL('..', import.meta.url));

test('seuls Linux x64 et Windows x64 sont des cibles portables', () => {
  for (const platform of ['linux', 'win32'])
    assert.doesNotThrow(() => assertPackagingTarget(platform, 'x64'));
  for (const [platform, arch] of [
    ['linux', 'arm64'], ['win32', 'arm64'], ['win32', 'ia32'],
    ['darwin', 'x64'], ['windows', 'x64'], ['freebsd', 'x64'],
  ]) assert.throws(() => assertPackagingTarget(platform, arch), /cibles requises/);
});

test('le manifeste Windows conserve le contrat et la valeur Linux par défaut', () => {
  const sha = 'b'.repeat(64);
  const linux = makeReleaseManifest('1.2.3', 'v22.23.5', sha);
  assert.equal(linux.platform, 'linux-x64');
  assert.deepEqual(makeReleaseManifest('1.2.3', 'v22.23.5', sha, 'win32-x64'), {
    ...linux, platform: 'win32-x64',
  });
  assert.equal(makeReleaseManifest('1.2.3', 'v22.23.5', sha, 'linux-x64').platform, 'linux-x64');
  // Runtime validation must also protect JS callers, not only the declaration file.
  for (const platform of ['win32-arm64', 'linux-arm64', 'windows-x64', ''])
    assert.throws(() => makeReleaseManifest('1.2.3', 'v22.23.5', sha, platform as 'win32-x64'), /Plateforme portable invalide/);
  assert.throws(() => makeReleaseManifest('../unsafe', 'v22.23.5', sha, 'win32-x64'), /Version Ft_Next invalide/);
  assert.throws(() => makeReleaseManifest('1.2.3', 'system', sha, 'win32-x64'), /Version Node invalide/);
  assert.throws(() => makeReleaseManifest('1.2.3', 'v22.23.5', 'bad', 'win32-x64'), /SHA256 Node invalide/);
});

test('le staging Windows copie seulement les entrées applicatives et les docs autorisées', async t => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'ft next windows & staging '));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const source = path.join(temp, 'checkout avec espaces');
  const stage = path.join(temp, 'sortie', 'Ft_Next');
  const included = [
    'src/server/index.ts', 'content/exercises.ts', 'public/icon.svg', 'dist/index.html', 'dist/server/index.js',
    'scripts/services.ts', 'scripts/path-identity.ts', 'scripts/Containerfile.runner',
    'scripts/seccomp-runner.json', 'scripts/runtime-services.mjs', 'scripts/migrate-postgres.mjs', 'scripts/sqlite-schema.mjs',
    'package.json', 'package-lock.json', 'vite.config.ts', 'index.html',
    'launch.sh', 'launch-desktop.sh', 'launch.cmd', 'launch-desktop.cmd', 'README.md', 'PROJECT_STATUS.md', 'docs/INSTALLATION.md',
    'docs/PORTABLE-LINUX.md', 'docs/PORTABLE-WINDOWS.md', 'docs/RUNNER_SECURITY.md', 'docs/RELEASES.md',
  ];
  const excluded = [
    '.local/db.json', '.env', '.git/config', 'tests/private.test.ts',
    'node_modules/dev-only/index.js', 'docs/private-notes.md', 'docs/.env',
    'scripts/package-windows.mjs', 'scripts/package-linux.mjs', 'scripts/build-server.mjs', 'release/old.zip',
    'runtime/node.exe',
  ];
  for (const relative of [...included, ...excluded]) {
    const file = path.join(source, relative);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, relative);
  }
  await stageApplication(source, stage);
  for (const relative of included)
    assert.equal(await readFile(path.join(stage, relative), 'utf8'), relative);
  for (const relative of excluded)
    await assert.rejects(readFile(path.join(stage, relative)), { code: 'ENOENT' });
  assert.deepEqual((await readdir(path.join(stage, 'docs'))).sort(), [
    'INSTALLATION.md', 'PORTABLE-LINUX.md', 'PORTABLE-WINDOWS.md', 'RELEASES.md', 'RUNNER_SECURITY.md',
  ]);
});

test('launch.cmd utilise le bootstrap et le runtime de secours seulement en récupération', async () => {
  const launcher = await readFile(path.join(repo, 'launch.cmd'), 'utf8');
  assert.match(launcher, /setlocal DisableDelayedExpansion/i);
  assert.match(launcher, /cd \/d "%~dp0"/i);
  assert.match(launcher, /set "FT_NEXT_BOOTSTRAP_NODE=%~dp0runtime\\node\.exe"/i);
  assert.match(launcher, /if exist "%~dp0\.local\\updates\\recovery\.json" set "FT_NEXT_BOOTSTRAP_NODE=%~dp0\.local\\updater-runtime\\node\.exe"/i);
  assert.match(launcher, /"%FT_NEXT_BOOTSTRAP_NODE%" "%~dp0bootstrap\.mjs"/);
  assert.match(launcher, /exit \/b %errorlevel%/i);
  assert.doesNotMatch(launcher, /^\s*(?:call\s+)?(?:node|npm|npx)(?:\.cmd|\.exe)?\s/im);
  assert.doesNotMatch(launcher, /%PATH%|%\*|EnableDelayedExpansion|--import|launch-portable\.ts/i);
});

test('le packager épingle le ZIP officiel, appelle npm sans shell et passe les chemins PowerShell en arguments', async () => {
  const script = await readFile(path.join(repo, 'scripts', 'package-windows.mjs'), 'utf8');
  assert.match(script, /const release = 'v22\.23\.5'/);
  assert.match(script, /const official = 'https:\/\/nodejs\.org\/dist'/);
  assert.match(script, /const nodeDir = `node-\$\{release\}-win-x64`/);
  assert.match(script, /const nodeZip = `\$\{nodeDir\}\.zip`/);
  assert.match(script, /expected !== await hashFile\(path\.join\(work, nodeZip\)\)/);
  assert.match(script, /copyFile\(path\.join\(extracted, nodeDir, 'node\.exe'\), path\.join\(stage, 'runtime', 'node\.exe'\)\)/);
  assert.match(script, /exec\(process\.execPath, \[npmCli, \.\.\.args\], \{ cwd, shell: false \}\)/);
  assert.match(script, /await npm\(\['run', 'build'\], repo\)/);
  assert.match(script, /await npm\(\['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'\], stage\)/);
  assert.match(script, /Add-Type -AssemblyName System\.IO\.Compression\.FileSystem/);
  assert.match(script, /\[System\.IO\.Compression\.ZipFile\]::ExtractToDirectory\(\$Archive, \$Destination\)/);
  assert.doesNotMatch(script, /Expand-Archive/);
  assert.match(script, /'-File', expand, path\.join\(work, nodeZip\), extracted/);
  assert.match(script, /'-File', compress, stage, archiveFile/);
  assert.match(script, /CreateFromDirectory\(\$Source, \$Archive,/);
  assert.match(script, /await prepareReleaseStage\(\{\s+stage, version, platform, nodeVersion: release, nodeArchiveSha256: expected/);
  assert.match(script, /await emitReleaseArtifacts\(/);
  // Vite empties dist/: the server bundle is compiled right after the UI build and
  // parsed by the embedded runtime, without any loader.
  assert.match(script, /await exec\(process\.execPath, \[path\.join\(repo, 'scripts', 'build-server\.mjs'\)\], \{ cwd: repo, shell: false \}\);\s+await download\(/);
  assert.match(script, /await exec\(node, \['--check', path\.join\(stage, 'dist', 'server', 'index\.js'\)\], \{\s+cwd: stage, shell: false, env:/);
  assert.match(script, /finally \{\s+await rm\(work, \{ recursive: true, force: true \}\)/);
  assert.doesNotMatch(script, /shell: true|exec\('npm(?:\.cmd)?'|copyFile\(process\.execPath/);
});

test('le packager Windows refuse Linux avant build, réseau ou sortie', { skip: process.platform === 'win32' }, async t => {
  const output = await mkdtemp(path.join(os.tmpdir(), 'ft next refused windows '));
  t.after(() => rm(output, { recursive: true, force: true }));
  const result = spawnSync(process.execPath, [path.join(repo, 'scripts', 'package-windows.mjs')], {
    encoding: 'utf8',
    timeout: 10000,
    env: { ...process.env, OUTPUT_DIR: output, PATH: '' },
  });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /hôte Windows x64 natif|Packaging portable indisponible/);
  assert.deepEqual(await readdir(output), []);
});
