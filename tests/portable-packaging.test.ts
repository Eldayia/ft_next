import { spawnSync } from 'node:child_process';
import { chmod, copyFile, mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertPackagingTarget, makeReleaseManifest, stageApplication } from '../scripts/portable-package-core.mjs';

test('le lanceur shell conserve les chemins, arguments et codes retour avec le bootstrap et le secours', async t => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'ft next shell fixture '));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const root = path.join(temp, 'installation portable');
  const bin = path.join(temp, 'fake commands');
  await mkdir(path.join(root, 'runtime', 'bin'), { recursive: true });
  await mkdir(bin);
  await symlink('/usr/bin/dirname', path.join(bin, 'dirname'));
  const runtimeNode = path.join(root, 'runtime', 'bin', 'node');
  const rescueNode = path.join(root, '.local', 'updater-runtime', 'node');
  const recoveryMarker = path.join(root, '.local', 'updates', 'recovery.json');
  const bootstrap = path.join(root, 'bootstrap.mjs');
  await mkdir(path.dirname(rescueNode), { recursive: true });
  await mkdir(path.dirname(recoveryMarker), { recursive: true });
  await copyFile(process.execPath, runtimeNode);
  await chmod(runtimeNode, 0o755);
  await copyFile(process.execPath, rescueNode);
  await chmod(rescueNode, 0o755);
  await writeFile(bootstrap, [
    'console.log(JSON.stringify({node:process.execPath,args:process.argv.slice(1),cwd:process.cwd(),path:process.env.PATH}));',
    'process.exitCode = Number(process.env.FT_NEXT_TEST_EXIT ?? "0");',
  ].join('\n'));
  const launcher = path.resolve('launch.sh');
  await copyFile(launcher, path.join(root, 'launch.sh'));
  const run = (exitCode: number) => spawnSync('/bin/sh', [path.join(root, 'launch.sh')], {
    cwd: temp, encoding: 'utf8', env: { PATH: bin, FT_NEXT_TEST_EXIT: String(exitCode) },
  });
  const assertBootstrap = (node: string, exitCode: number) => {
    const result = run(exitCode);
    assert.equal(result.error, undefined);
    assert.equal(result.status, exitCode, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), {
      node, args: [bootstrap], cwd: root, path: bin,
    });
    assert.equal(result.stderr, '');
  };
  await t.test('sans marqueur, le runtime normal est utilisé même si le secours existe', () => {
    assertBootstrap(runtimeNode, 0);
  });
  await t.test('le code de sortie non nul du bootstrap est transmis', () => {
    assertBootstrap(runtimeNode, 37);
  });
  await t.test('le marqueur exact choisit le secours même si le runtime normal existe', async () => {
    await writeFile(recoveryMarker, JSON.stringify({ schema: 1, jobId: 'a'.repeat(32) }));
    assertBootstrap(rescueNode, 0);
  });
  await t.test('la récupération fonctionne sans runtime normal et transmet son code de sortie', async () => {
    await rm(runtimeNode);
    assertBootstrap(rescueNode, 41);
  });
  await t.test('sans secours, une récupération échoue sans reprendre le runtime normal', async () => {
    await copyFile(process.execPath, runtimeNode);
    await chmod(runtimeNode, 0o755);
    await rm(rescueNode);
    const result = run(0);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /Runtime Node embarqué absent/);
    assert.ok(result.stderr.includes(rescueNode));
  });
});

test('la cible et le manifeste sont strictement validés', () => {
  assert.doesNotThrow(() => assertPackagingTarget('linux', 'x64'));
  assert.doesNotThrow(() => assertPackagingTarget('darwin', 'arm64'));
  assert.throws(() => assertPackagingTarget('darwin', 'x64'), /darwin\/arm64/);
  assert.throws(() => assertPackagingTarget('linux', 'arm64'), /linux\/x64/);
  assert.deepEqual(makeReleaseManifest('1.2.3', 'v26.14.0', 'a'.repeat(64)), {
    name: 'Ft_Next', version: '1.2.3', platform: 'linux-x64', node: 'v26.14.0',
    nodeArchiveSha256: 'a'.repeat(64),
  });
  assert.equal(makeReleaseManifest('1.2.3', 'v26.14.0', 'a'.repeat(64), 'darwin-arm64').platform, 'darwin-arm64');
  assert.throws(() => makeReleaseManifest('1.2.3', 'v26.14.0', 'a'.repeat(64), 'darwin-x64' as any), /Plateforme portable invalide/);
  assert.throws(() => makeReleaseManifest('1.2.3', 'v26.14.0', 'bad'), /SHA256 Node invalide/);
});

test('le staging inclut les sources/dist requis mais exclut secrets, tests et dépendances dev', async t => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'ft next staging fixture '));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const repo = path.join(temp, 'checkout with spaces');
  const stage = path.join(temp, 'stage with spaces', 'Ft_Next');
  const files = [
    'src/server/index.ts', 'content/exercises.ts', 'public/icon.svg', 'dist/index.html', 'dist/server/index.js',
    'scripts/services.ts', 'scripts/path-identity.ts', 'scripts/Containerfile.runner',
    'scripts/seccomp-runner.json', 'scripts/runtime-services.mjs', 'scripts/migrate-postgres.mjs', 'scripts/sqlite-schema.mjs',
    'package.json', 'package-lock.json', 'vite.config.ts', 'index.html', 'launch.sh', 'launch-desktop.sh',
    '.local/db.json', 'tests/private.test.ts', 'node_modules/dev-only/index.js',
  ];
  for (const relative of files) {
    const file = path.join(repo, relative);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, relative);
  }
  await stageApplication(repo, stage);
  for (const relative of files.slice(0, -3))
    assert.equal(await readFile(path.join(stage, relative), 'utf8'), relative);
  for (const excluded of ['.local/db.json', 'tests/private.test.ts', 'node_modules/dev-only/index.js'])
    await assert.rejects(readFile(path.join(stage, excluded)));
  // The compiled runtime's plain-MJS scripts are mandatory, never silently skipped.
  await rm(path.join(repo, 'scripts/sqlite-schema.mjs'));
  await assert.rejects(stageApplication(repo, path.join(temp, 'incomplete')), { code: 'ENOENT' });
});

test('tar est résolu par PATH sans shell, entrées relatives ignorées, et un tar relatif explicite est refusé', { skip: process.platform === 'win32' }, async t => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'ft next tar resolution '));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const { resolveTar, extractPortable } = await import(new URL('../scripts/portable-archive.mjs', import.meta.url).href);
  const real = await resolveTar();
  assert.ok(path.isAbsolute(real), real);
  assert.equal(path.basename(real), 'tar');
  // A relative PATH entry, or a non-executable file, is never selected.
  const fake = path.join(temp, 'fake bin'), realDirectory = path.dirname(real);
  await mkdir(fake, { recursive: true });
  await writeFile(path.join(fake, 'tar'), '#!/bin/sh\nexit 0\n');
  await assert.rejects(resolveTar({ env: { PATH: `relative/dir${path.delimiter}${fake}` } }), /tar introuvable/);
  assert.equal(await resolveTar({ env: { PATH: `${fake}${path.delimiter}${realDirectory}` } }), real);
  await chmod(path.join(fake, 'tar'), 0o755);
  assert.equal(await resolveTar({ env: { PATH: `${fake}${path.delimiter}${realDirectory}` } }), path.join(fake, 'tar'));
  assert.equal(await resolveTar({ env: { PATH: `relative/dir${path.delimiter}${fake}` } }), path.join(fake, 'tar'));
  await assert.rejects(resolveTar({ env: { PATH: '' } }), /tar introuvable/);
  await assert.rejects(resolveTar({ env: {} }), /tar introuvable/);
  // The smoke helper still validates archive paths and refuses a relative executable.
  const extracted = path.join(temp, 'extracted');
  await mkdir(extracted);
  await assert.rejects(extractPortable({ archive: path.join(temp, 'missing.tar.gz'), destination: extracted, platform: 'linux-x64', tar: 'tar' }),
    /Absolute tar executable required/);
});
