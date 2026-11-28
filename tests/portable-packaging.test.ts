import { spawn, spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { chmod, copyFile, mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { afterLocalPodmanPreflight, assertLocalPodman, assertPortFree, openBrowserBestEffort, resolvePort, stopChild } from '../scripts/portable-launcher-core.js';
import { assertPackagingTarget, makeReleaseManifest, stageApplication } from '../scripts/portable-package-core.mjs';

test('FT_NEXT_PORT vide retombe sur NEXT_PORT, puis sur 4318', () => {
  assert.equal(resolvePort({ FT_NEXT_PORT: '', NEXT_PORT: '4500' }), 4500);
  assert.equal(resolvePort({ FT_NEXT_PORT: '', NEXT_PORT: '' }), 4318);
  assert.equal(resolvePort({ FT_NEXT_PORT: '4600', NEXT_PORT: '4500' }), 4600);
  assert.throws(() => resolvePort({ FT_NEXT_PORT: '0' }), /Port invalide/);
  assert.throws(() => resolvePort({ NEXT_PORT: 'abc' }), /Port invalide/);
});

test('Podman distant ou indéterminable bloque tous les effets avant services/secrets', async () => {
  let effects = 0;
  const startServices = () => { effects++; return 'started'; };
  const local = { status: 0, stdout: 'false\n', stderr: '' };
  assert.equal(await afterLocalPodmanPreflight(() => local, startServices), 'started');
  assert.equal(effects, 1);

  await assert.rejects(
    afterLocalPodmanPreflight(() => ({ status: 0, stdout: 'true\n', stderr: '' }), startServices),
    /mode distant/,
  );
  await assert.rejects(
    afterLocalPodmanPreflight(() => ({ status: 0, stdout: '', stderr: '' }), startServices),
    /Impossible de confirmer/,
  );
  await assert.rejects(
    afterLocalPodmanPreflight(() => ({ status: 1, stdout: '', stderr: 'mock failure' }), startServices),
    /mock failure/,
  );
  assert.equal(effects, 1, 'aucun callback de services ne s’exécute après un préflight refusé');
  assert.throws(() => assertLocalPodman({ status: 0, stdout: 'UNKNOWN', stderr: '' }), /refusé par sécurité/);
});

test('le contrôle de port refuse un port déjà écouté', async t => {
  const listener = net.createServer();
  await new Promise<void>(resolve => listener.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    if (listener.listening) {
      await new Promise<void>((resolve, reject) => listener.close(error => error ? reject(error) : resolve()));
    }
    assert.equal(listener.listening, false);
  });
  const address = listener.address();
  assert(address && typeof address !== 'string');
  await assert.rejects(assertPortFree(address.port), /déjà utilisé/);
});

test('l’erreur asynchrone d’xdg-open est facultative et laisse le serveur actif', async t => {
  const messages: string[] = [];
  const server = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
  t.after(() => stopChild(server, 100));
  assert.notEqual(server.pid, undefined);
  await new Promise(resolve => setTimeout(resolve, 50));
  const opener = Object.assign(new EventEmitter(), { unref() {} });
  assert.doesNotThrow(() => openBrowserBestEffort(
    'http://127.0.0.1:4318',
    (() => {
      queueMicrotask(() => opener.emit('error', new Error('ENOENT')));
      return opener;
    }) as unknown as typeof spawn,
    message => messages.push(message),
  ));
  await new Promise(resolve => setImmediate(resolve));
  assert.match(messages.join('\n'), /ouvre http:\/\/127\.0\.0\.1:4318 manuellement/);
  process.kill(server.pid!, 0);
});

test('le nettoyage arrête uniquement le processus serveur qu’il reçoit', async t => {
  const server = spawn(process.execPath, ['-e', 'process.on("SIGTERM", () => {}); setInterval(() => {}, 1000)']);
  const unrelated = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
  t.after(async () => {
    await Promise.all([stopChild(server, 100), stopChild(unrelated, 100)]);
  });
  assert.notEqual(server.pid, undefined);
  assert.notEqual(unrelated.pid, undefined);
  await new Promise(resolve => setTimeout(resolve, 100));
  await stopChild(server, 100);
  assert.throws(() => process.kill(server.pid!, 0), { code: 'ESRCH' });
  assert.equal(unrelated.exitCode, null);
  process.kill(unrelated.pid!, 0);
});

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
  assert.throws(() => assertPackagingTarget('darwin', 'arm64'), /linux\/x64/);
  assert.throws(() => assertPackagingTarget('linux', 'arm64'), /linux\/x64/);
  assert.deepEqual(makeReleaseManifest('1.2.3', 'v22.23.5', 'a'.repeat(64)), {
    name: 'Ft_Next', version: '1.2.3', platform: 'linux-x64', node: 'v22.23.5',
    nodeArchiveSha256: 'a'.repeat(64),
  });
  assert.throws(() => makeReleaseManifest('1.2.3', 'v22.23.5', 'bad'), /SHA256 Node invalide/);
});

test('le staging inclut les sources/dist requis mais exclut secrets, tests et dépendances dev', async t => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'ft next staging fixture '));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const repo = path.join(temp, 'checkout with spaces');
  const stage = path.join(temp, 'stage with spaces', 'Ft_Next');
  const files = [
    'src/server/index.ts', 'content/exercises.ts', 'public/icon.svg', 'dist/index.html',
    'scripts/services.ts', 'scripts/path-identity.ts', 'scripts/Containerfile.runner',
    'scripts/seccomp-runner.json', 'scripts/launch-portable.ts', 'scripts/portable-launcher-core.ts',
    'package.json', 'package-lock.json', 'vite.config.ts', 'index.html', 'launch.sh', 'launch-desktop.sh',
    '.local/db.json', 'tests/private.test.ts', 'node_modules/dev-only/index.js',
  ];
  for (const relative of files) {
    const file = path.join(repo, relative);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, relative);
  }
  await stageApplication(repo, stage);
  for (const relative of files.slice(0, 15))
    assert.equal(await readFile(path.join(stage, relative), 'utf8'), relative);
  for (const excluded of ['.local/db.json', 'tests/private.test.ts', 'node_modules/dev-only/index.js'])
    await assert.rejects(readFile(path.join(stage, excluded)));
});
