import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { chmod, copyFile, cp, lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { gunzipSync } from 'node:zlib';
import {
  assertCompleteStage, assertNoSymlinks, emitReleaseArtifacts, hashFile,
  prepareReleaseStage, removeDependencyBins, stageApplication,
} from '../scripts/portable-package-core.mjs';
import { BUNDLE_MAGIC, createUpdateBundle, extractUpdateBundle, requiredApplicationFiles } from '../scripts/update-bundle.mjs';
import { serviceFingerprint, updatePaths } from '../scripts/update-core.mjs';

const exec = promisify(execFile);
const repo = fileURLToPath(new URL('..', import.meta.url));
const kernel = [
  'bootstrap.mjs', 'scripts/update-bundle.mjs', 'scripts/update-core.mjs',
  'scripts/update-helper.mjs', 'scripts/supervisor.mjs', 'scripts/podman-target.mjs',
];
// The compiled production runtime ships beside the legacy sources in every release.
const compiledRuntime = ['dist/server/index.js', 'scripts/runtime-services.mjs', 'scripts/migrate-postgres.mjs', 'scripts/sqlite-schema.mjs'];
const application = [
  ...requiredApplicationFiles('linux-x64').filter(name => name.startsWith('src/') || name.startsWith('content/')),
  'src/server/index.ts', 'src/server/db.ts', 'content/exercises.ts', 'public/icon.svg', 'dist/index.html',
  'scripts/services.ts', 'scripts/path-identity.ts', 'scripts/Containerfile.runner',
  'scripts/seccomp-runner.json', ...compiledRuntime,
  'package-lock.json', 'vite.config.ts', 'index.html', 'launch.sh', 'launch-desktop.sh', 'launch.cmd', 'launch-desktop.cmd',
];
const optional = [
  'install.sh', 'Install-Ft_Next.ps1', 'Install-Ft_Next.cmd', 'scripts/install-managed.mjs',
  'scripts/windows-installer.iss', 'scripts/update-core.d.mts', 'README.md', 'PROJECT_STATUS.md', 'LICENSE',
  'docs/INSTALLATION.md', 'docs/PORTABLE-WINDOWS.md', 'docs/RELEASES.md',
];

async function files(root: string, names: string[]) {
  for (const name of names) {
    await mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await writeFile(path.join(root, name), `fixture:${name}\n`);
  }
}

async function fixture(temp: string, platform: 'linux-x64' | 'win32-x64') {
  const source = path.join(temp, 'checkout & espaces');
  const stage = path.join(temp, 'Ft_Next');
  await files(source, [...application, ...kernel, ...optional,
    '.local/db.json', '.env', '.git/config', 'tests/private.test.ts',
    'node_modules/typescript/index.js', 'docs/private.txt', 'scripts/unlisted.mjs']);
  await writeFile(path.join(source, 'package.json'), JSON.stringify({
    name: 'ft_next', version: '1.2.3', type: 'module',
    dependencies: { example: '1.0.0', express: '1.0.0', pg: '1.0.0', tsx: '1.0.0' },
    devDependencies: { typescript: '1.0.0' },
  }));
  await writeFile(path.join(source, 'package-lock.json'), JSON.stringify({
    lockfileVersion: 3, packages: {
      '': { name: 'ft_next', version: '1.2.3' },
      'node_modules/example': { version: '1.0.0' },
      'node_modules/express': { version: '1.0.0' },
      'node_modules/pg': { version: '1.0.0' },
      'node_modules/tsx': { version: '1.0.0' },
      'node_modules/typescript': { version: '1.0.0', dev: true },
    },
  }));
  await files(source, ['dist/assets/main.js']);
  await writeFile(path.join(source, 'dist/index.html'), '<script type="module" src="/assets/main.js"></script>\n');
  await stageApplication(source, stage);
  await files(stage, [
    platform === 'linux-x64' ? 'runtime/bin/node' : 'runtime/node.exe', 'runtime/LICENSE',
    'node_modules/example/LICENSE', 'node_modules/example/index.js',
    'node_modules/tsx/dist/loader.mjs',
    'node_modules/.bin/fake-command', 'node_modules/example/node_modules/.bin/fake-nested',
  ]);
  await writeFile(path.join(stage, 'node_modules/example/package.json'), JSON.stringify({
    name: 'example', version: '1.0.0', license: 'MIT',
  }));
  for (const name of ['express', 'pg', 'tsx']) {
    await mkdir(path.join(stage, 'node_modules', name), { recursive: true });
    await writeFile(path.join(stage, 'node_modules', name, 'package.json'), JSON.stringify({ name, version: '1.0.0' }));
  }
  return { source, stage };
}

test('le staging exige le noyau entier dès sa présence et copie les installateurs nommés', async t => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'ft next kernel staging '));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const { source, stage } = await fixture(temp, 'linux-x64');
  await assertCompleteStage(stage);
  for (const name of [...kernel, ...compiledRuntime.filter(name => name.startsWith('scripts/')), ...optional])
    assert.equal(await readFile(path.join(stage, name), 'utf8'), `fixture:${name}\n`);
  assert.equal(await readFile(path.join(stage, 'dist/server/index.js'), 'utf8'), 'fixture:dist/server/index.js\n');
  const installer = await lstat(path.join(stage, 'install.sh'));
  assert.equal(installer.isFile(), true);
  if (process.platform !== 'win32')
    assert.equal(installer.mode & 0o111, 0o111);
  for (const name of ['.local', '.env', '.git', 'tests', 'docs/private.txt', 'node_modules/typescript', 'scripts/unlisted.mjs'])
    await assert.rejects(lstat(path.join(stage, name)), { code: 'ENOENT' });
  await rm(path.join(source, 'scripts/supervisor.mjs'));
  await assert.rejects(stageApplication(source, path.join(temp, 'incomplete')), { code: 'ENOENT' });
});

test('le staging ne déréférence pas un lien vers un secret', { skip: process.platform === 'win32' }, async t => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'ft next source link '));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const { source } = await fixture(temp, 'linux-x64');
  await symlink(path.join(source, '.local/db.json'), path.join(source, 'src/private.json'));
  await assert.rejects(stageApplication(source, path.join(temp, 'linked')), /Lien interdit/);
});

for (const [directory, relative] of [
  ['docs', 'INSTALLATION.md'], ['scripts', 'services.ts'],
  ['src', 'server/index.ts'], ['content', 'exercises.ts'], ['public', 'icon.svg'], ['dist', 'index.html'],
]) {
  for (const location of ['interne', 'externe']) {
    test(`le staging refuse la racine ${directory} liée vers un répertoire ${location} sans copier son secret`, {
      skip: process.platform === 'win32',
    }, async t => {
      const temp = await mkdtemp(path.join(os.tmpdir(), 'ft next ancestor link '));
      t.after(() => rm(temp, { recursive: true, force: true }));
      const { source } = await fixture(temp, 'linux-x64');
      const target = location === 'interne'
        ? path.join(source, '.local', `linked-${directory}`)
        : path.join(temp, `outside-${directory}`);
      await cp(path.join(source, directory), target, { recursive: true });
      await writeFile(path.join(target, relative), 'ANCESTOR SECRET MUST NOT COPY');
      await rm(path.join(source, directory), { recursive: true });
      await symlink(target, path.join(source, directory), 'dir');
      const stage = path.join(temp, 'unsafe stage');
      await assert.rejects(stageApplication(source, stage), /Lien interdit/);
      await assert.rejects(readFile(path.join(stage, directory, relative)), { code: 'ENOENT' });
      assert.equal(await readFile(path.join(target, relative), 'utf8'), 'ANCESTOR SECRET MUST NOT COPY');
    });
  }
}

test('le staging et le contrôle des arbres refusent aussi un lien à la racine source ou dans ses ancêtres', {
  skip: process.platform === 'win32',
}, async t => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'ft next source ancestor '));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const { source } = await fixture(temp, 'linux-x64');
  for (const [label, target, suffix] of [
    ['root alias', source, ''], ['parent alias', temp, path.basename(source)],
  ]) {
    const alias = path.join(temp, label);
    await symlink(target, alias, 'dir');
    const linkedSource = path.join(alias, suffix);
    const stage = path.join(temp, `rejected ${label}`);
    await assert.rejects(stageApplication(linkedSource, stage), /Lien interdit dans un ancêtre source/);
    await assert.rejects(lstat(stage), { code: 'ENOENT' });
    await assert.rejects(assertNoSymlinks(path.join(linkedSource, 'src/server')), /Lien interdit dans un ancêtre source/);
  }
});

test('le staging exige les scripts MJS du runtime compilé et le contrôle du paquet le serveur compilé', async t => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'ft next compiled runtime staging '));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const { source, stage } = await fixture(temp, 'linux-x64');
  await rm(path.join(source, 'scripts/migrate-postgres.mjs'));
  await assert.rejects(stageApplication(source, path.join(temp, 'missing runtime script')), { code: 'ENOENT' });
  for (const name of compiledRuntime) {
    await rm(path.join(stage, name));
    await assert.rejects(assertCompleteStage(stage), { code: 'ENOENT' });
    await files(stage, [name]);
  }
  // A directory where the bundle is expected is not a server.
  await rm(path.join(stage, 'dist/server/index.js'));
  await mkdir(path.join(stage, 'dist/server/index.js'));
  await assert.rejects(assertCompleteStage(stage), /Paquet portable incomplet : dist\/server\/index\.js/);
});

test('build-server : bundle ESM relocalisable, paquets npm et scripts MJS externes, sans chargeur legacy, idempotent', async t => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'ft next build server '));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const { buildServer, SERVER_ENTRY, SERVER_BUNDLE } = await import(new URL('../scripts/build-server.mjs', import.meta.url).href);
  assert.equal(SERVER_BUNDLE, 'dist/server/index.js');
  assert.equal(SERVER_ENTRY, 'src/server/index.ts');
  // The contract output lives two levels under the repository, like src/server,
  // so import.meta.dirname (../..) still names the installation root.
  const outfile = path.join(repo, SERVER_BUNDLE);
  const result = await buildServer({ repo });
  assert.equal(result.outfile, outfile);
  assert.ok(result.bytes > 0);
  const text = await readFile(outfile, 'utf8');
  // npm packages stay external: resolved at runtime from the payload's node_modules.
  assert.ok(result.externals.some((name: string) => !name.startsWith('.')), 'external npm packages expected');
  assert.doesNotMatch(result.externals.join('\n'), /^(?:tsx|esbuild|@esbuild\/)/m);
  assert.doesNotMatch(text, /node_modules\/tsx|node_modules\/esbuild/);
  // Plain MJS scripts stay runtime modules beside the bundle, never compiled in.
  assert.ok(result.externals.includes('../../scripts/update-core.mjs'), result.externals.join(', '));
  assert.ok(result.externals.includes('../../scripts/podman-target.mjs'), result.externals.join(', '));
  assert.ok(!text.includes(repo) && !text.includes(repo.split(path.sep).join('/')), 'absolute build path leaked');
  assert.match(text, /import\.meta\.(?:dirname|url)/);
  // The bundle parses as ESM (the embedded runtime re-checks it at packaging time).
  const checked = spawnSync(process.execPath, ['--check', outfile], { encoding: 'utf8' });
  assert.equal(checked.status, 0, checked.stderr);
  const map = JSON.parse(await readFile(`${outfile}.map`, 'utf8'));
  assert.ok(map.sources.length > 0 && map.sources.every((source: string) => !path.isAbsolute(source)), 'portable sourcemap');
  // A bundle written elsewhere would address the scripts by a machine-specific
  // path: refused before esbuild runs, identically on every OS (a post-build scan
  // would depend on where the output sits relative to the repository), so nothing
  // is written there. The contract location itself is enforced, not just "inside".
  const outside = path.join(temp, 'index.js');
  const misplaced = path.join(repo, 'dist', 'server', 'elsewhere.js');
  for (const outfile of [outside, misplaced]) {
    await assert.rejects(buildServer({ repo, outfile }), /Bundle non relocalisable/);
    await assert.rejects(lstat(outfile), { code: 'ENOENT' });
    await assert.rejects(lstat(`${outfile}.map`), { code: 'ENOENT' });
  }
  // The CLI writes exactly dist/server/index.js and is idempotent.
  const run = () => spawnSync(process.execPath, [path.join(repo, 'scripts', 'build-server.mjs')], { encoding: 'utf8', cwd: temp });
  const first = run();
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /dist\/server\/index\.js/);
  const digest = await hashFile(outfile);
  assert.equal(run().status, 0);
  assert.equal(await hashFile(outfile), digest, 'rebuilding the same sources must reproduce the same bytes');
  const refused = spawnSync(process.execPath, [path.join(repo, 'scripts', 'build-server.mjs'), '--out', 'elsewhere'], { encoding: 'utf8', cwd: temp });
  assert.equal(refused.status, 1);
});

async function compiledPayload(t: { after: (fn: () => Promise<void>) => void }, {
  server = 'import express from "express"; console.log(typeof express);',
  supervisor = [
    'import path from "node:path";',
    'export const buildSupervisorArguments = (root, entry) => entry === "server" ? [path.join(root, "dist", "server", "index.js")]',
    '  : [path.join(root, "scripts", "runtime-services.mjs")];',
  ].join('\n'),
} = {}) {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'ft next compiled smoke '));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const payload = path.join(temp, 'Ft_Next');
  await files(payload, [...compiledRuntime, 'node_modules/tsx/dist/loader.mjs', 'node_modules/tsx/package.json', 'node_modules/pg/package.json']);
  await writeFile(path.join(payload, 'dist/server/index.js'), server);
  await writeFile(path.join(payload, 'scripts/supervisor.mjs'), supervisor);
  await mkdir(path.join(payload, 'node_modules', 'express'), { recursive: true });
  await writeFile(path.join(payload, 'node_modules/express/package.json'), '{"name":"express","main":"index.js"}');
  await writeFile(path.join(payload, 'node_modules/express/index.js'), 'module.exports = {};\n');
  const env: Record<string, string> = { PATH: '' };
  for (const key of ['SystemRoot', 'WINDIR', 'COMSPEC', 'PATHEXT']) if (process.env[key]) env[key] = process.env[key]!;
  return { payload, env };
}

test('smoke du serveur compilé : le superviseur lance dist/server/index.js directement, sans tsx, paquets résolus dans le paquet', async t => {
  const { smoke } = { smoke: await import(new URL('../scripts/smoke-release.mjs', import.meta.url).href) };
  const { payload, env } = await compiledPayload(t);
  const report = await smoke.verifyCompiledRuntime({ payload, node: process.execPath, env });
  assert.deepEqual(report.supervisorArguments.server, [path.join(payload, 'dist', 'server', 'index.js')]);
  assert.deepEqual(report.supervisorArguments.services, [path.join(payload, 'scripts', 'runtime-services.mjs')]);
  assert.deepEqual(report.externals, ['express']);
  assert.equal(report.path, '');
});

test('smoke du serveur compilé : repli tsx, chargeur legacy, paquet absent, syntaxe invalide ou script manquant sont refusés', async t => {
  const { smoke } = { smoke: await import(new URL('../scripts/smoke-release.mjs', import.meta.url).href) };
  const verify = async (options: Parameters<typeof compiledPayload>[1], pattern: RegExp) => {
    const { payload, env } = await compiledPayload(t, options);
    await assert.rejects(smoke.verifyCompiledRuntime({ payload, node: process.execPath, env }), pattern, JSON.stringify(options).slice(0, 200));
  };
  await verify({ supervisor: 'export const buildSupervisorArguments = () => ["--import", "file:///tsx/dist/loader.mjs", "src/server/index.ts"];' },
    /supervisor must start dist\/server\/index\.js directly/);
  await verify({ server: 'import "tsx";' }, /legacy loader/);
  await verify({ server: 'import "left-pad";' }, /Cannot find package|missing from the payload/);
  await verify({ server: 'import express from "express"; const = ;' }, /SyntaxError|Unexpected/);
  const missing = await compiledPayload(t);
  await rm(path.join(missing.payload, 'scripts/migrate-postgres.mjs'));
  await assert.rejects(smoke.verifyCompiledRuntime({ payload: missing.payload, node: process.execPath, env: missing.env }), { code: 'ENOENT' });
  const empty = await compiledPayload(t);
  await writeFile(path.join(empty.payload, 'dist/server/index.js'), '');
  await assert.rejects(smoke.verifyCompiledRuntime({ payload: empty.payload, node: process.execPath, env: empty.env }), /Compiled server bundle missing or empty/);
});

test('la préparation refuse un runtime contenant npm ou des fichiers supplémentaires', async t => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'ft next minimal runtime '));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const { stage } = await fixture(temp, 'linux-x64');
  await files(stage, ['runtime/bin/npm']);
  await assert.rejects(prepareReleaseStage({
    stage, version: '1.2.3', platform: 'linux-x64', nodeVersion: 'v22.23.5', nodeArchiveSha256: 'a'.repeat(64),
  }), /Runtime portable non minimal/);
});

test('la préparation refuse une dépendance marquée dev dans le lockfile même si npm l’a installée', async t => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'ft next reject dev dependencies '));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const { stage } = await fixture(temp, 'linux-x64');
  await files(stage, ['node_modules/typescript/index.js']);
  await assert.rejects(prepareReleaseStage({
    stage, version: '1.2.3', platform: 'linux-x64', nodeVersion: 'v22.23.5', nodeArchiveSha256: 'a'.repeat(64),
  }), /Dépendance de développement interdite/);
});

test('seuls les shims node_modules/.bin sont retirés, les autres liens sont refusés', { skip: process.platform === 'win32' }, async t => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'ft next dependency links '));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const { stage } = await fixture(temp, 'linux-x64');
  const outside = path.join(temp, 'outside.txt');
  await writeFile(outside, 'do not remove');
  await rm(path.join(stage, 'node_modules/.bin'), { recursive: true });
  await symlink(outside, path.join(stage, 'node_modules/.bin'));
  await removeDependencyBins(stage);
  await assert.rejects(lstat(path.join(stage, 'node_modules/.bin')), { code: 'ENOENT' });
  await assert.rejects(lstat(path.join(stage, 'node_modules/example/node_modules/.bin')), { code: 'ENOENT' });
  assert.equal(await readFile(outside, 'utf8'), 'do not remove');
  await symlink(outside, path.join(stage, 'node_modules/example/secret'));
  await assert.rejects(removeDependencyBins(stage), /Lien interdit/);
  await assert.rejects(assertNoSymlinks(stage), /Lien interdit/);
  await assert.rejects(createUpdateBundle({
    sourceRoot: stage, destination: path.join(temp, 'forbidden.update.gz'), version: '1.2.3', platform: 'linux-x64',
  }), /BUNDLE_LINK_FORBIDDEN/);
});

for (const platform of ['linux-x64', 'win32-x64'] as const) {
  test(`bundle réel et métadonnées cohérentes : ${platform} (archive portable simulée)`, async t => {
    const temp = await mkdtemp(path.join(os.tmpdir(), 'ft next release & metadata '));
    t.after(() => rm(temp, { recursive: true, force: true }));
    const { stage } = await fixture(temp, platform);
    const fingerprint = await prepareReleaseStage({
      stage, version: '1.2.3', platform, nodeVersion: 'v22.23.5', nodeArchiveSha256: 'a'.repeat(64),
    });
    assert.equal(fingerprint, await serviceFingerprint(stage));
    const manifest = JSON.parse(await readFile(path.join(stage, 'release.json'), 'utf8'));
    assert.deepEqual(manifest, {
      name: 'Ft_Next', version: '1.2.3', platform, node: 'v22.23.5', nodeArchiveSha256: 'a'.repeat(64),
      updaterProtocol: 1, stateCompatibility: 1, serviceFingerprint: fingerprint,
    });
    const licenses = JSON.parse(await readFile(path.join(stage, 'THIRD-PARTY-LICENSES.json'), 'utf8'));
    assert.deepEqual(licenses.map((item: { name: string }) => item.name).sort(), ['example', 'express', 'pg', 'tsx']);
    assert.deepEqual(licenses.find((item: { name: string }) => item.name === 'example'), {
      name: 'example', version: '1.0.0', license: 'MIT',
      licenseFiles: ['THIRD-PARTY-LICENSES/example/LICENSE'],
    });
    assert.equal(await readFile(path.join(stage, 'NODE-LICENSE'), 'utf8'), 'fixture:runtime/LICENSE\n');
    const work = path.join(temp, 'artifacts');
    const out = path.join(temp, 'output');
    await mkdir(work);
    await mkdir(out);
    await writeFile(path.join(out, 'user-file.txt'), 'preserve');
    const portableFilename = `Ft_Next-v1.2.3-${platform}.${platform === 'linux-x64' ? 'tar.gz' : 'zip'}`;
    const metadata = await emitReleaseArtifacts({
      stage, work, out, version: '1.2.3', platform, nodeVersion: 'v22.23.5',
      serviceFingerprint: fingerprint, portableFilename,
      buildPortable: destination => writeFile(destination, 'portable archive fixture'),
    });
    assert.deepEqual((await readdir(out)).sort(), [
      portableFilename, `Ft_Next-v1.2.3-${platform}.update.gz`, `${platform}-metadata.json`, 'SHA256SUMS', 'user-file.txt',
    ].sort());
    assert.deepEqual(JSON.parse(await readFile(path.join(out, `${platform}-metadata.json`), 'utf8')), metadata);
    assert.equal(metadata.schema, 1);
    assert.equal(metadata.nodeVersion, 'v22.23.5');
    assert.equal(metadata.serviceFingerprint, fingerprint);
    assert.equal(metadata.artifact.format, 'ftnext-gzip-v1');
    assert.equal(metadata.artifact.nodeVersion, 'v22.23.5');
    assert.equal(metadata.portable.bytes, Buffer.byteLength('portable archive fixture'));
    assert.equal(metadata.portable.sha256, await hashFile(path.join(out, portableFilename)));
    const bundlePath = path.join(out, metadata.artifact.filename);
    const compressed = await readFile(bundlePath);
    assert.equal(metadata.artifact.bytes, compressed.length);
    assert.equal(metadata.artifact.sha256, await hashFile(bundlePath));
    const expanded = gunzipSync(compressed);
    assert(expanded.subarray(0, BUNDLE_MAGIC.length).equals(BUNDLE_MAGIC));
    const size = expanded.readUInt32BE(BUNDLE_MAGIC.length);
    const start = BUNDLE_MAGIC.length + 4;
    const header = JSON.parse(expanded.subarray(start, start + size).toString('utf8'));
    const names: string[] = header.files.map((file: { path: string }) => file.path);
    assert.equal(metadata.artifact.entries, names.length);
    assert.equal(metadata.artifact.expandedBytes, header.files.reduce((sum: number, file: { bytes: number }) => sum + file.bytes, 0));
    for (const name of [
      'scripts/update-core.mjs', 'scripts/supervisor.mjs', 'release.json',
      platform === 'linux-x64' ? 'runtime/bin/node' : 'runtime/node.exe', 'runtime/LICENSE',
      ...compiledRuntime,
    ]) assert(names.includes(name), name);
    assert(!names.some(name => /\.bin|\.local|\.git|typescript|private|tests\/|npm-cli/.test(name)));
    // Stable wrappers/bootstrap and operator docs are shipped only by the portable archive.
    for (const name of ['bootstrap.mjs', 'launch.sh', 'launch-desktop.sh', 'launch.cmd', 'launch-desktop.cmd', 'README.md', 'PROJECT_STATUS.md', 'docs/INSTALLATION.md', 'docs/RELEASES.md', 'install.sh'])
      assert(!names.includes(name), name);
    const extracted = path.join(temp, 'extracted');
    await extractUpdateBundle({ archive: bundlePath, stageRoot: extracted, expected: { version: '1.2.3', platform } });
    await assertNoSymlinks(extracted);
    assert.equal(await serviceFingerprint(extracted), fingerprint);
    const sums = await readFile(path.join(out, 'SHA256SUMS'), 'utf8');
    for (const name of [portableFilename, metadata.artifact.filename, `${platform}-metadata.json`])
      assert(sums.includes(`${await hashFile(path.join(out, name))}  ${name}\n`));
    assert.equal(await readFile(path.join(out, 'user-file.txt'), 'utf8'), 'preserve');
    const secondWork = path.join(temp, 'second-artifacts');
    await mkdir(secondWork);
    await assert.rejects(emitReleaseArtifacts({
      stage, work: secondWork, out, version: '1.2.3', platform, nodeVersion: 'v22.23.5',
      serviceFingerprint: fingerprint, portableFilename,
      buildPortable: destination => writeFile(destination, 'must not overwrite'),
    }), /Sortie déjà présente/);
    assert.equal(await readFile(path.join(out, portableFilename), 'utf8'), 'portable archive fixture');
  });
}

test('archive Linux native : racine Ft_Next et fichiers stables présents, aucun secret ni lien', {
  skip: process.platform !== 'linux',
}, async t => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'ft next native tar '));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const { stage } = await fixture(temp, 'linux-x64');
  const fingerprint = await prepareReleaseStage({
    stage, version: '1.2.3', platform: 'linux-x64', nodeVersion: 'v22.23.5', nodeArchiveSha256: 'a'.repeat(64),
  });
  const work = path.join(temp, 'artifacts');
  const out = path.join(temp, 'out');
  await mkdir(work);
  const metadata = await emitReleaseArtifacts({
    stage, work, out, version: '1.2.3', platform: 'linux-x64', nodeVersion: 'v22.23.5',
    serviceFingerprint: fingerprint, portableFilename: 'Ft_Next-v1.2.3-linux-x64.tar.gz',
    buildPortable: destination => exec('tar', ['-czf', destination, '-C', temp, 'Ft_Next']),
  });
  const archive = path.join(out, metadata.portable.filename);
  const listing = (await exec('tar', ['-tzf', archive])).stdout;
  for (const name of ['bootstrap.mjs', 'launch.sh', 'launch-desktop.sh', 'launch.cmd', 'launch-desktop.cmd', 'install.sh', 'README.md', 'PROJECT_STATUS.md', 'docs/RELEASES.md', 'runtime/bin/node', 'runtime/LICENSE', ...compiledRuntime])
    assert(listing.includes(`Ft_Next/${name}\n`), name);
  assert(!listing.split('\n').some(name => /(?:^|\/)(?:\.local|\.git|\.bin|tests|typescript|npm)(?:\/|$)/.test(name)));
  const unpacked = path.join(temp, 'portable-extracted');
  await mkdir(unpacked);
  await exec('tar', ['-xzf', archive, '-C', unpacked]);
  await assertNoSymlinks(unpacked);
  for (const name of ['PROJECT_STATUS.md', 'docs/RELEASES.md'])
    assert.equal(await readFile(path.join(unpacked, 'Ft_Next', name), 'utf8'), `fixture:${name}\n`);
  assert.equal(await serviceFingerprint(path.join(unpacked, 'Ft_Next')), fingerprint);
});

test('les wrappers sélectionnent le secours exactement quand le marqueur noyau existe', { skip: process.platform !== 'linux' }, async t => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'ft next bootstrap & spaces '));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const root = path.join(temp, 'installation');
  await mkdir(path.join(root, 'runtime/bin'), { recursive: true });
  await copyFile(process.execPath, path.join(root, 'runtime/bin/node'));
  await chmod(path.join(root, 'runtime/bin/node'), 0o755);
  await copyFile(path.join(repo, 'launch.sh'), path.join(root, 'launch.sh'));
  await writeFile(path.join(root, 'bootstrap.mjs'), 'console.log(JSON.stringify({node:process.execPath,cwd:process.cwd()}));\n');
  const paths = updatePaths(root, 'a'.repeat(32));
  await mkdir(path.dirname(paths.rescueNode), { recursive: true });
  await copyFile(process.execPath, paths.rescueNode);
  await chmod(paths.rescueNode, 0o755);
  for (const recovering of [false, true]) {
    if (recovering) {
      await mkdir(path.dirname(paths.recovery), { recursive: true });
      await writeFile(paths.recovery, '{"schema":1}');
      await rm(path.join(root, 'runtime'), { recursive: true });
    }
    const result = spawnSync('/bin/sh', [path.join(root, 'launch.sh')], { encoding: 'utf8', cwd: temp });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), {
      node: recovering ? paths.rescueNode : path.join(root, 'runtime/bin/node'), cwd: root,
    });
  }
  await rm(paths.rescueNode);
  const missing = spawnSync('/bin/sh', [path.join(root, 'launch.sh')], { encoding: 'utf8' });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /Runtime Node embarqué absent/);
});

test('smoke Linux réel : Node copié dans le runtime lance tsx sans les shims .bin ni dépendances dev', {
  skip: process.platform !== 'linux' || process.arch !== 'x64',
}, async t => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'ft next embedded tsx '));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const stage = path.join(temp, 'Ft_Next');
  await mkdir(path.join(stage, 'runtime/bin'), { recursive: true });
  const node = path.join(stage, 'runtime/bin/node');
  await copyFile(process.execPath, node);
  await chmod(node, 0o755);
  for (const name of ['tsx', 'esbuild', '@esbuild/linux-x64']) {
    await mkdir(path.dirname(path.join(stage, 'node_modules', name)), { recursive: true });
    await cp(path.join(repo, 'node_modules', name), path.join(stage, 'node_modules', name), { recursive: true });
  }
  await writeFile(path.join(stage, 'package.json'), '{"type":"module"}');
  const smoke = path.join(temp, 'smoke.ts');
  await writeFile(smoke, 'enum Value { answer = 42 }; console.log(JSON.stringify({value:Value.answer,node:process.execPath}));\n');
  await assertNoSymlinks(stage);
  const result = await exec(node, [
    '--import', pathToFileURL(path.join(stage, 'node_modules/tsx/dist/loader.mjs')).href,
    smoke,
  ], { cwd: temp, env: { ...process.env, PATH: '', NODE_PATH: '', NODE_OPTIONS: '' } });
  assert.deepEqual(JSON.parse(result.stdout), { value: 42, node });
  await assert.rejects(lstat(path.join(stage, 'node_modules/.bin')), { code: 'ENOENT' });
  await assert.rejects(lstat(path.join(stage, 'node_modules/typescript')), { code: 'ENOENT' });
});

test('le packager macOS refuse tout hôte autre que macOS arm64 avant build, réseau ou sortie', {
  skip: process.platform === 'darwin' && process.arch === 'arm64',
}, async t => {
  const output = await mkdtemp(path.join(os.tmpdir(), 'ft next refused macos '));
  t.after(() => rm(output, { recursive: true, force: true }));
  const result = spawnSync(process.execPath, [path.join(repo, 'scripts', 'package-macos.mjs')], {
    encoding: 'utf8', timeout: 10000, env: { ...process.env, OUTPUT_DIR: output, PATH: '' },
  });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /macOS Apple Silicon \(arm64\) natif|Packaging portable indisponible/);
  assert.deepEqual(await readdir(output), []);
  const script = await readFile(path.join(repo, 'scripts', 'package-macos.mjs'), 'utf8');
  assert.match(script, /const release = 'v22\.23\.5';/);
  assert.match(script, /SHASUMS256\.txt officiel/);
  assert.match(script, /'--no-mac-metadata'/);
  assert.match(script, /COPYFILE_DISABLE: '1'/);
  // tar is resolved through PATH (no hard-coded /usr/bin/tar), and the server
  // bundle is compiled after Vite then parsed by the embedded runtime.
  assert.doesNotMatch(script, /\/usr\/bin\/tar/);
  assert.match(script, /const tar = await resolveTar\(\);\s+const download = /);
  assert.match(script, /exec\(tar, \['--no-mac-metadata', '-czf'/);
  assert.match(script, /await exec\(process\.execPath, \[path\.join\(repo, 'scripts', 'build-server\.mjs'\)\], \{ cwd: repo \}\);\s+const nodeDir/);
  assert.match(script, /await exec\(node, \['--check', path\.join\(stage, 'dist', 'server', 'index\.js'\)\]/);
});

test('macOS : bundle de mise à jour et paquet portable partagent la disposition POSIX', () => {
  assert.ok(requiredApplicationFiles('darwin-arm64').includes('runtime/bin/node'));
  assert.ok(!requiredApplicationFiles('darwin-arm64').includes('runtime/node.exe'));
  assert.throws(() => requiredApplicationFiles('darwin-x64' as any), /UNSUPPORTED_PLATFORM/);
});
