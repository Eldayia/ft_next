import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {cp, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile, realpath} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';

// These build/release tools are plain Node ESM and intentionally need no tsx runtime.
const {assembleRelease, buildInstaller, releaseNames, verifyIdentity, validateDraft, resolveReleaseRef, MANIFESTS} =
  await import(new URL('../scripts/assemble-release.mjs', import.meta.url).href);
const {nextVersion, planRelease, withVersion} =
  await import(new URL('../scripts/prepare-release.mjs', import.meta.url).href);
const {windowsSetupArguments} = await import(new URL('../scripts/smoke-release.mjs', import.meta.url).href);
const platforms = ['linux-x64', 'win32-x64', 'darwin-arm64'] as const;
const version = '1.2.3';
const commit = 'a'.repeat(40);
const fingerprint = 'b'.repeat(64);
const digest = (data: string) => ({bytes: Buffer.byteLength(data), sha256: createHash('sha256').update(data).digest('hex')});

async function fixture(t: {after: (fn: () => Promise<void>) => void}, windowsVersion = version) {
  // Resolve the real scratch root: macOS exposes its per-user tmpdir under the
  // /var -> /private/var link, which release path checks refuse by design.
  const base = os.tmpdir();
  await mkdir(base, {recursive: true});
  const root = await mkdtemp(path.join(await realpath(base), 'ft next release fixtures é '));
  t.after(() => rm(root, {recursive: true, force: true}));
  const directories: string[] = [];
  for (const platform of platforms) {
    const directory = path.join(root, platform);
    await mkdir(directory);
    const v = platform === 'win32-x64' ? windowsVersion : version;
    const names = releaseNames(v, platform);
    const bundle = `${platform} fixture update bytes`;
    const portable = `${platform} fixture portable bytes`;
    const meta = {
      schema: 1, version: v, platform, nodeVersion: 'v22.23.5', serviceFingerprint: fingerprint,
      artifact: {platform, filename: names.bundle, format: 'ftnext-gzip-v1', ...digest(bundle),
        expandedBytes: 4096, entries: 12, nodeVersion: 'v22.23.5'},
      portable: {filename: names.portable, ...digest(portable)},
    };
    await writeFile(path.join(directory, names.metadata), JSON.stringify(meta));
    await writeFile(path.join(directory, names.bundle), bundle);
    await writeFile(path.join(directory, names.portable), portable);
    await writeFile(path.join(directory, names.installer), `${platform} offline installer fixture`);
    // Stale or unrelated input files must never enter the assembled release.
    await writeFile(path.join(directory, 'old.zip'), 'stale');
    directories.push(directory);
  }
  const outputDir = path.join(root, 'fresh final');
  return {
    root, directories, outputDir,
    run: (overrides = {}) => assembleRelease({
      metadataDirs: directories, outputDir, version, commit, expectedCommit: commit, ...overrides,
    }),
  };
}

async function mutateMetadata(directory: string, fn: (meta: any) => void) {
  const filename = path.join(directory, (await readdir(directory)).find(name => name.endsWith('-metadata.json'))!);
  const meta = JSON.parse(await readFile(filename, 'utf8'));
  fn(meta);
  await writeFile(filename, JSON.stringify(meta));
}

test('assemblage: trois plateformes, manifestes exacts et SHA256SUMS exhaustif, aucun ancien asset', async t => {
  const f = await fixture(t);
  const {manifest, manifests, filenames} = await f.run();
  assert.deepEqual(Object.keys(manifest).sort(), [
    'schema', 'repository', 'version', 'tag', 'commit', 'minUpdaterProtocol', 'stateCompatibility',
    'serviceFingerprint', 'artifacts',
  ].sort());
  assert.equal(manifest.repository, 'Eldayia/ft_next');
  assert.equal(manifest.schema, 1);
  assert.equal(manifest.version, version);
  assert.equal(manifest.tag, `v${version}`);
  assert.equal(manifest.commit, commit);
  assert.equal(manifest.serviceFingerprint, fingerprint);
  assert.equal(manifest.minUpdaterProtocol, 1);
  assert.equal(manifest.stateCompatibility, 1);
  // update-manifest.json keeps exactly the historical pair: 0.4.0 updaters reject anything else.
  assert.deepEqual(manifest.artifacts.map((a: {platform: string}) => a.platform), ['linux-x64', 'win32-x64']);
  assert.deepEqual(JSON.parse(await readFile(path.join(f.outputDir, 'update-manifest.json'), 'utf8')), manifest);
  const mac = JSON.parse(await readFile(path.join(f.outputDir, 'update-manifest-darwin-arm64.json'), 'utf8'));
  assert.deepEqual(mac, manifests['update-manifest-darwin-arm64.json']);
  assert.deepEqual({...mac, artifacts: undefined}, {...manifest, artifacts: undefined});
  assert.deepEqual(mac.artifacts.map((a: {platform: string}) => a.platform), ['darwin-arm64']);
  assert.deepEqual(MANIFESTS.flatMap((m: {platforms: string[]}) => m.platforms).sort(), [...platforms].sort());
  const expected = ['SHA256SUMS', 'update-manifest.json', 'update-manifest-darwin-arm64.json', ...platforms.flatMap(platform => {
    const names = releaseNames(version, platform);
    return [names.bundle, names.portable, names.installer];
  })].sort();
  assert.deepEqual(filenames, expected);
  assert.deepEqual((await readdir(f.outputDir)).sort(), expected);
  const lines = (await readFile(path.join(f.outputDir, 'SHA256SUMS'), 'utf8')).trimEnd().split('\n');
  assert.equal(lines.length, 3 * platforms.length + MANIFESTS.length);
  for (const line of lines) {
    const [sha, name] = line.split('  ');
    assert.ok(expected.includes(name));
    assert.notEqual(name, 'SHA256SUMS');
    assert.equal(sha, createHash('sha256').update(await readFile(path.join(f.outputDir, name))).digest('hex'));
  }
});

test('assemblage refuse une plateforme manquante ou dupliquée', async t => {
  const f = await fixture(t);
  await assert.rejects(f.run({metadataDirs: [f.directories[0]]}), /Exactly one distinct directory per platform/);
  await assert.rejects(f.run({metadataDirs: f.directories.slice(0, 2)}), /Exactly one distinct directory per platform/);
  await assert.rejects(f.run({metadataDirs: [f.directories[0], f.directories[0], f.directories[1]]}), /Exactly one distinct directory per platform/);
  const duplicate = path.join(f.root, 'duplicate linux');
  await cp(f.directories[0], duplicate, {recursive: true});
  await assert.rejects(f.run({metadataDirs: [f.directories[0], duplicate, f.directories[1]]}), /Duplicate platform/);
});

test('assemblage refuse plateforme inconnue et métadonnées dupliquées', async t => {
  const f = await fixture(t);
  const metadata = path.join(f.directories[1], 'win32-x64-metadata.json');
  await cp(metadata, path.join(f.directories[1], 'second-metadata.json'));
  await assert.rejects(f.run(), /Exactly one platform metadata/);
  await rm(path.join(f.directories[1], 'second-metadata.json'));
  await mutateMetadata(f.directories[1], meta => { meta.platform = 'darwin-x64'; });
  await rename(metadata, path.join(f.directories[1], 'darwin-x64-metadata.json'));
  await assert.rejects(f.run(), /Unknown platform/);
});

for (const kind of ['bundle', 'portable'] as const) {
  test(`assemblage rehash ${kind}: refuse contenu altéré de même taille`, async t => {
    const f = await fixture(t);
    const file = path.join(f.directories[0], releaseNames(version, 'linux-x64')[kind]);
    const bytes = await readFile(file);
    bytes[0] ^= 1;
    await writeFile(file, bytes);
    await assert.rejects(f.run(), /Asset digest mismatch/);
    await assert.rejects(readFile(path.join(f.outputDir, 'update-manifest.json')), {code: 'ENOENT'});
  });
}

test('assemblage refuse taille annoncée fausse et nom arbitraire', async t => {
  const f = await fixture(t);
  await mutateMetadata(f.directories[0], meta => { meta.artifact.bytes++; });
  await assert.rejects(f.run(), /Asset digest mismatch/);
  await mutateMetadata(f.directories[0], meta => { meta.artifact.bytes--; meta.artifact.filename = '../escape.update.gz'; });
  await assert.rejects(f.run(), /Artifact target mismatch/);
});

test('assemblage refuse version/fingerprint divergents', async t => {
  const f = await fixture(t, '1.2.4');
  await assert.rejects(f.run(), /Metadata version mismatch/);
  const matching = await fixture(t);
  await mutateMetadata(matching.directories[1], meta => { meta.serviceFingerprint = 'c'.repeat(64); });
  await assert.rejects(matching.run(), /Service fingerprint mismatch/);
});

test('assemblage refuse commit incorrect ou non strict, versions et Node non épinglés', async t => {
  const f = await fixture(t);
  for (const bad of ['', 'abc', 'a'.repeat(39), 'A'.repeat(40), 'c'.repeat(40), commit + '\n'])
    await assert.rejects(f.run({commit: bad}), /Commit identity mismatch/);
  for (const bad of ['v1.2.3', '1.2.3-beta', '01.2.3', '../1.2.3', '1.2.3\n', '9007199254740992.2.3'])
    await assert.rejects(f.run({version: bad}), /Invalid stable version/);
  await mutateMetadata(f.directories[0], meta => { meta.nodeVersion = 'v22.23.6'; });
  await assert.rejects(f.run(), /Unexpected embedded Node version/);
});

test('assemblage ne réutilise jamais un dossier final existant et exige tous les installables', async t => {
  const f = await fixture(t);
  await mkdir(f.outputDir);
  await writeFile(path.join(f.outputDir, 'keep'), 'user file');
  await assert.rejects(f.run(), {code: 'EEXIST'});
  assert.equal(await readFile(path.join(f.outputDir, 'keep'), 'utf8'), 'user file');
  await rm(f.outputDir, {recursive: true});
  await rm(path.join(f.directories[1], releaseNames(version, 'win32-x64').installer));
  await assert.rejects(f.run(), {code: 'ENOENT'});
  const mac = await fixture(t);
  await rm(path.join(mac.directories[2], releaseNames(version, 'darwin-arm64').installer));
  await assert.rejects(mac.run(), {code: 'ENOENT'});
});

test('gardes: branche sans publication autorisée, tags lightweight/annotés existants exacts', async () => {
  const base = {version, commit, head: commit, publish: true, ref: `refs/tags/v${version}`};
  await verifyIdentity({...base, remoteTags: `${commit}\t${base.ref}\n`});
  await verifyIdentity({...base, remoteTags: `${'d'.repeat(40)}\t${base.ref}\n${commit}\t${base.ref}^{}\n`});
  await verifyIdentity({...base, publish: false, ref: 'refs/heads/feature/windows-release', remoteTags: ''});
  await assert.rejects(verifyIdentity({...base, ref: 'refs/heads/main', remoteTags: ''}), /Stable tag/);
  await assert.rejects(verifyIdentity({...base, ref: 'refs/tags/v1.2.4', remoteTags: ''}), /Stable tag/);
  await assert.rejects(verifyIdentity({...base, remoteTags: `${'d'.repeat(40)}\t${base.ref}\n`}), /Remote tag commit mismatch/);
  await assert.rejects(verifyIdentity({...base, remoteTags: ''}), /Remote tag missing/);
  await assert.rejects(verifyIdentity({...base, head: 'c'.repeat(40), remoteTags: ''}), /Checkout commit identity mismatch/);
  await assert.rejects(verifyIdentity({...base, ref: 'refs/tags/v1.2.3;touch x', remoteTags: ''}), /Stable tag/);
  await assert.rejects(verifyIdentity({...base, remoteTags: `${commit}\t${base.ref}\n${commit}\trefs/tags/other\n`}), /Unexpected remote tag/);
});

test('gardes: ref de tag créée par le run, acceptée seulement depuis un dispatch main et toujours épinglée', async () => {
  const tag = `refs/tags/v${version}`;
  const main = {githubRef: 'refs/heads/main', eventName: 'workflow_dispatch'};
  assert.equal(resolveReleaseRef({...main, releaseRef: tag}), tag);
  assert.equal(resolveReleaseRef({...main, releaseRef: ''}), 'refs/heads/main');
  assert.equal(resolveReleaseRef({...main, releaseRef: undefined}), 'refs/heads/main');
  assert.equal(resolveReleaseRef({githubRef: tag, eventName: 'push', releaseRef: tag}), tag);
  for (const bad of [
    {...main, releaseRef: 'refs/tags/v1.2.3-beta'}, {...main, releaseRef: 'refs/tags/v01.2.3'},
    {...main, releaseRef: 'refs/tags/v1.2.3\nx'}, {...main, releaseRef: 'refs/heads/other'},
    {...main, releaseRef: 'v1.2.3'},
    {...main, githubRef: 'refs/heads/feature', releaseRef: tag},
    {...main, eventName: 'push', releaseRef: tag},
    {githubRef: 'refs/tags/v1.2.2', eventName: 'push', releaseRef: tag},
  ]) assert.throws(() => resolveReleaseRef(bad), /Unauthorized release ref override/);
  // The explicit ref changes nothing about the identity checks themselves.
  const base = {version, commit, head: commit, publish: true, ref: tag};
  await verifyIdentity({...base, remoteTags: `${'d'.repeat(40)}\t${tag}\n${commit}\t${tag}^{}\n`});
  await assert.rejects(verifyIdentity({...base, version: '1.2.4', remoteTags: `${commit}\t${tag}\n`}), /Stable tag/);
  await assert.rejects(verifyIdentity({...base, remoteTags: `${'d'.repeat(40)}\t${tag}\n`}), /Remote tag commit mismatch/);
});

test('version de release: bump ou version explicite strictement supérieure, jamais de prérelease', () => {
  assert.equal(nextVersion({current: '1.2.3', bump: 'patch'}), '1.2.4');
  assert.equal(nextVersion({current: '1.2.3', bump: 'minor'}), '1.3.0');
  assert.equal(nextVersion({current: '1.2.3', bump: 'major'}), '2.0.0');
  assert.equal(nextVersion({current: '1.2.3', bump: 'patch', version: '1.10.0'}), '1.10.0');
  assert.equal(nextVersion({current: '1.2.3', bump: 'patch', version: ''}), '1.2.4');
  for (const bad of ['1.2.3', '1.2.2', '1.1.9', '0.9.9', '1.2.4-beta', 'v1.2.4', '01.2.4', ' 1.2.4', '1.2.4\n', '1.2', '9007199254740992.0.0'])
    assert.throws(() => nextVersion({current: '1.2.3', bump: 'patch', version: bad}), /greater|stable X\.Y\.Z|range/);
  for (const bad of ['', 'none', 'PATCH', undefined])
    assert.throws(() => nextVersion({current: '1.2.3', bump: bad}), /bump must be/);
  assert.throws(() => nextVersion({current: '1.2.3-rc', bump: 'patch'}), /Current version/);
});

test('plan de release: tag existant, validation sans écriture, bump uniquement depuis main', () => {
  const sha = 'e'.repeat(40);
  const dispatch = {eventName: 'workflow_dispatch', ref: 'refs/heads/main', sha, current: '1.2.3', bump: 'minor', version: '', publish: 'true'};
  assert.deepEqual(planRelease(dispatch), {mode: 'bump', publish: true, version: '1.3.0', ref: 'refs/tags/v1.3.0', sha: ''});
  assert.equal(planRelease({...dispatch, version: '2.0.0'}).version, '2.0.0');
  assert.deepEqual(planRelease({...dispatch, publish: 'false'}), {mode: 'validate', publish: false, version: '', ref: 'refs/heads/main', sha});
  assert.equal(planRelease({...dispatch, ref: 'refs/heads/feature', publish: 'false'}).mode, 'validate');
  assert.deepEqual(planRelease({...dispatch, eventName: 'push', ref: 'refs/tags/v1.2.3', publish: ''}),
    {mode: 'tag', publish: true, version: '', ref: 'refs/tags/v1.2.3', sha});
  assert.equal(planRelease({...dispatch, ref: 'refs/tags/v1.2.3', publish: 'false'}).publish, false);
  assert.equal(planRelease({...dispatch, ref: 'refs/tags/v1.2.3'}).mode, 'tag');
  for (const bad of [
    {ref: 'refs/heads/feature'}, {ref: 'refs/pull/1/merge'}, {version: '1.2.3'}, {version: '1.2.4-beta'},
    {publish: 'yes'}, {publish: 'false', version: '1.2.4'}, {ref: 'refs/tags/v1.2.3', version: '1.2.4'},
    {eventName: 'push'}, {eventName: 'schedule'}, {sha: 'abc'}, {bump: 'none'},
  ]) assert.throws(() => planRelease({...dispatch, ...bad}));
});

test('écriture de version: seuls les champs version changent, mise en forme conservée', () => {
  assert.equal(withVersion('{"name":"x","version":"1.2.3","scripts":{"a":"b"}}\n', '1.2.4', 1),
    '{"name":"x","version":"1.2.4","scripts":{"a":"b"}}\n');
  const lock = '{\n  "version": "1.2.3",\n  "packages": {\n    "": {\n      "version": "1.2.3"\n    },\n    "node_modules/y": {\n      "version": "9.9.9"\n    }\n  }\n}\n';
  const next = withVersion(lock, '1.2.4', 2);
  assert.equal(next, lock.replace('"1.2.3"', '"1.2.4"').replace('"1.2.3"', '"1.2.4"'));
  assert.match(next, /"9\.9\.9"/);
  assert.throws(() => withVersion('{}', '1.2.4', 1), /Version field not found/);
});

test('publication: seule une draft de même tag/version/commit/manifeste est reprenable', () => {
  const identity = {version, commit, body: 'exact manifest identity', filenames: ['one.zip', 'two.exe']};
  const draft = {id: 42, draft: true, prerelease: false, tag_name: `v${version}`, name: `Ft_Next v${version}`,
    target_commitish: commit, body: identity.body, assets: [{name: 'one.zip'}]};
  assert.doesNotThrow(() => validateDraft(draft, identity));
  for (const change of [
    {draft: false}, {prerelease: true}, {tag_name: 'v1.2.4'}, {name: 'another release'}, {target_commitish: 'main'},
    {body: 'another build'}, {assets: [{name: 'unknown.exe'}]},
    {assets: [{name: 'one.zip'}, {name: 'one.zip'}]},
  ]) assert.throws(() => validateDraft({...draft, ...change}, identity), /Refusing|Unexpected draft assets/);
});

test('smoke setup: /DIR et /NOSHORTCUTS, arguments littéraux espaces/Unicode, log temporaire explicite', () => {
  const target = path.join(os.tmpdir(), 'installation hors ligne é 漢字');
  const logFile = path.join(os.tmpdir(), 'diagnostic é', 'setup.log');
  const args = windowsSetupArguments({target, logFile});
  assert.deepEqual(args, [
    '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/SP-',
    `/DIR=${target}`, '/NOSHORTCUTS', `/LOG=${logFile}`,
  ]);
  assert.ok(!args.some((arg: string) => arg.startsWith('/TARGET=') || arg.startsWith('/TASKS=')));
  assert.throws(() => windowsSetupArguments({target: 'relative', logFile}), /Absolute setup target/);
});

test('contrat smoke/Inno: même destination explicite, aucun raccourci ni log dans le HOME réel', async () => {
  const inno = await readFile(new URL('../scripts/windows-installer.iss', import.meta.url), 'utf8');
  const smoke = await readFile(new URL('../scripts/smoke-release.mjs', import.meta.url), 'utf8');
  assert.match(inno, /ExpandConstant\('\{param:DIR\}'\)/);
  assert.match(inno, /Target := EffectiveTarget\(''\)/);
  assert.match(inno, /--target "' \+ EffectiveTarget\(''\)/);
  assert.match(inno, /\/NOSHORTCUTS/);
  assert.match(inno, /if NoShortcuts then[\s\S]*?--no-shortcuts/);
  assert.match(inno, /LogDirectory := ExtractFileDir\(EffectiveTarget\(''\)\)/);
  assert.match(smoke, /windowsSetupArguments\(\{target, logFile: setupLog\}\)/);
  assert.match(smoke, /Silent no-shortcuts install changed real Windows shortcuts/);
  assert.match(smoke, /Smoke diagnostics leaked into real Windows LocalAppData/);
});

test('extraction partagée: API smoke conservée, helper pur et aucun import assemble vers smoke', async () => {
  const helper = await import(new URL('../scripts/portable-archive.mjs', import.meta.url).href);
  const smoke = await import(new URL('../scripts/smoke-release.mjs', import.meta.url).href);
  assert.equal(smoke.extractPortable, helper.extractPortable);
  const assembleSource = await readFile(new URL('../scripts/assemble-release.mjs', import.meta.url), 'utf8');
  const helperSource = await readFile(new URL('../scripts/portable-archive.mjs', import.meta.url), 'utf8');
  assert.match(assembleSource, /import \{extractPortable\} from '\.\/portable-archive\.mjs'/);
  assert.doesNotMatch(assembleSource, /smoke-release\.mjs/);
  assert.doesNotMatch(helperSource, /assemble-release\.mjs|smoke-release\.mjs|process\.argv/);
});

test('CLI installer: vrai main Windows atteint extraction puis compilation sans cycle TLA (simulation Linux)', {
  skip: process.platform !== 'linux' || process.arch !== 'x64',
}, async t => {
  const f = await fixture(t);
  const directory = f.directories[1];
  const names = releaseNames(version, 'win32-x64');
  await rm(path.join(directory, names.installer));
  const cli = fileURLToPath(new URL('../scripts/assemble-release.mjs', import.meta.url));
  const iss = fileURLToPath(new URL('../scripts/windows-installer.iss', import.meta.url));
  const events = path.join(f.root, 'events.log');
  const systemRoot = path.join(f.root, 'fake Windows é');
  const powershell = path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const compiler = path.join(f.root, 'fake Inno é', 'ISCC.exe');
  const temporary = path.join(f.root, 'temporary');
  await mkdir(temporary);
  const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
  async function executable(filename: string, source: string) {
    await mkdir(path.dirname(filename), {recursive: true});
    const script = filename + '.mjs';
    await writeFile(script, source);
    await writeFile(filename, `#!/bin/sh\nexec ${quote(process.execPath)} ${quote(script)} "$@"\n`, {mode: 0o755});
  }
  await executable(powershell, [
    'import assert from "node:assert/strict";',
    'import {appendFile,mkdir,readFile,writeFile} from "node:fs/promises";',
    'import path from "node:path";',
    'const args=process.argv.slice(2);',
    'assert.deepEqual(args.slice(0,6),["-NoProfile","-NonInteractive","-ExecutionPolicy","Bypass","-File",args[5]]);',
    'assert.equal(path.basename(args[5]),"expand-portable.ps1");',
    `assert.equal(args[6],${JSON.stringify(path.join(directory, names.portable))});`,
    'assert.equal(args.length,8);',
    'const script=await readFile(args[5],"utf8");',
    'assert.ok(script.includes("[System.IO.Compression.ZipFile]::ExtractToDirectory($Archive, $Destination)"));',
    'assert.ok(script.includes("Unsafe archive path"));',
    'await mkdir(path.join(args[7],"Ft_Next"));',
    'await writeFile(path.join(args[7],"Ft_Next","extracted.txt"),"private extraction fixture");',
    `await appendFile(${JSON.stringify(events)},"extraction\\n");`,
  ].join('\n'));
  await executable(compiler, [
    'import assert from "node:assert/strict";',
    'import {appendFile,readFile,writeFile} from "node:fs/promises";',
    'import path from "node:path";',
    'const args=process.argv.slice(2);',
    'assert.equal(args.length,4);',
    'assert.ok(args[0].startsWith("/DPayloadDir="));',
    `assert.equal(args[1],${JSON.stringify(`/DOutputDir=${directory}`)});`,
    `assert.equal(args[2],${JSON.stringify(`/DAppVersion=${version}`)});`,
    `assert.equal(args[3],${JSON.stringify(iss)});`,
    'assert.equal(await readFile(path.join(args[0].slice("/DPayloadDir=".length),"extracted.txt"),"utf8"),"private extraction fixture");',
    `await appendFile(${JSON.stringify(events)},"compilation\\n");`,
    `await writeFile(${JSON.stringify(path.join(directory, names.installer))},"nonempty compiled setup fixture");`,
  ].join('\n'));
  const entry = path.join(f.root, 'cli-entry.mjs');
  await writeFile(entry, [
    // Import native builtins before the test-only platform override. No production
    // bypass is introduced: only this child sees win32 and private fake tools.
    'import "node:child_process"; import "node:os"; import "node:path";',
    'Object.defineProperty(process,"platform",{value:"win32"});',
    `process.argv=[process.execPath,${JSON.stringify(cli)},"installer","--metadata-dir",${JSON.stringify(directory)}];`,
    `await import(${JSON.stringify(new URL('../scripts/assemble-release.mjs', import.meta.url).href)});`,
  ].join('\n'));
  const exec = promisify(execFile);
  const result = await exec(process.execPath, [entry], {
    env: {...process.env, SystemRoot: systemRoot, ISCC_PATH: compiler, TMPDIR: temporary},
    timeout: 10_000,
  });
  assert.match(result.stdout, /Built offline installer:/);
  assert.doesNotMatch(result.stderr, /unsettled top-level await/);
  assert.equal(await readFile(events, 'utf8'), 'extraction\ncompilation\n');
  assert.equal(await readFile(path.join(directory, names.installer), 'utf8'), 'nonempty compiled setup fixture');
  assert.deepEqual(await readdir(temporary), [], 'Private extracted payload must be cleaned up');
  t.diagnostic('CLI child exited 0; extraction and compiler reached; setup output nonempty.');
});

test('installable Linux autoextractible: payload inclus et arguments espaces/Unicode conservés sans téléchargement', {
  skip: process.platform !== 'linux',
}, async t => {
  const f = await fixture(t);
  const names = releaseNames(version, 'linux-x64');
  const directory = f.directories[0];
  const payloadParent = path.join(f.root, 'offline source é');
  const payload = path.join(payloadParent, 'Ft_Next');
  const target = path.join(f.root, 'target with spaces été');
  await mkdir(payload, {recursive: true});
  await writeFile(path.join(payload, 'install.sh'), '#!/bin/sh\nset -eu\ntest "$1" = --target\ntest "$3" = --no-shortcuts\nprintf "%s" "$2" > "$2"\n', {mode: 0o755});
  const exec = promisify(execFile);
  await exec('/usr/bin/tar', ['-czf', path.join(directory, names.portable), '-C', payloadParent, 'Ft_Next']);
  const portable = await readFile(path.join(directory, names.portable));
  await mutateMetadata(directory, meta => {
    meta.portable.bytes = portable.length;
    meta.portable.sha256 = createHash('sha256').update(portable).digest('hex');
  });
  await rm(path.join(directory, names.installer));
  await buildInstaller(directory);
  await exec('/bin/sh', [path.join(directory, names.installer), '--target', target, '--no-shortcuts'], {
    env: {...process.env, PATH: '/usr/bin:/bin'}, timeout: 10_000,
  });
  assert.equal(await readFile(target, 'utf8'), target);
  await assert.rejects(buildInstaller(directory), /Installer output already exists/);
});

test('workflows: packaging Linux, Windows et macOS obligatoire, tests CI réutilisés avant packaging et permissions minimales', async () => {
  // Normalize so a CRLF checkout can never hide a contract change (see .gitattributes).
  const read = async (name: string) =>
    (await readFile(new URL(`../.github/workflows/${name}`, import.meta.url), 'utf8')).replaceAll('\r\n', '\n');
  const release = await read('release.yml');
  const ci = await read('ci.yml');
  assert.match(ci, /^  workflow_call:$/m);
  assert.match(release, /^  tests:\n    needs: \[prepare, identity\]\n    uses: \.\/\.github\/workflows\/ci\.yml\n    with:\n      ref: \$\{\{ needs\.prepare\.outputs\.sha \}\}$/m);
  assert.match(release, /^  identity:\n    needs: prepare$/m);
  assert.match(release, /^  package-linux:\n    needs: \[prepare, identity, tests\]$/m);
  assert.match(release, /^  package-windows:\n    needs: \[prepare, identity, tests\]$/m);
  assert.match(release, /^  package-macos:\n    needs: \[prepare, identity, tests\]\n    runs-on: macos-15$/m);
  assert.match(release, /needs: \[prepare, package-linux, package-windows, package-macos\]/);
  assert.match(release, /needs: \[prepare, package-linux, package-windows, package-macos, assemble\]/);
  assert.match(release, /--metadata-dir release-input\/macos/);
  assert.match(release, /release-final\/update-manifest-darwin-arm64\.json/);
  assert.match(ci, /^        os: \[windows-2025, macos-15\]$/m);
  // The pipeline runs on the commit `prepare` produced, never on a floating ref.
  assert.doesNotMatch(release, /RELEASE_COMMIT: \$\{\{ github\.sha \}\}/);
  const checkouts = release.match(/actions\/checkout@/g)!.length;
  assert.equal(release.match(/^          ref: \$\{\{ needs\.prepare\.outputs\.sha \}\}$/gm)!.length, checkouts - 1);
  assert.equal(ci.match(/^          ref: \$\{\{ inputs\.ref \}\}$/gm)!.length, ci.match(/actions\/checkout@/g)!.length);
  assert.match(ci, /^    inputs:\n      # [^\n]*\n      ref:\n/m);
  for (const job of ['identity', 'package-linux', 'package-windows', 'package-macos', 'assemble'])
    assert.match(release.slice(release.indexOf(`\n  ${job}:`)), /RELEASE_COMMIT: \$\{\{ needs\.prepare\.outputs\.sha \}\}\n\s+RELEASE_REF: \$\{\{ needs\.prepare\.outputs\.ref \}\}\n\s+PUBLISH_REQUESTED: \$\{\{ needs\.prepare\.outputs\.publish \}\}/);
  assert.match(release, /^    if: needs\.prepare\.outputs\.publish == 'true'$/m);
  assert.match(release, /^  group: \$\{\{ \(github\.event_name == 'push' \|\| inputs\.publish\) && 'release-publish' \|\| /m);
  assert.match(release, /cancel-in-progress: false/);
  assert.match(release, /^        if: steps\.plan\.outputs\.mode == 'bump'$/m);
  // Only `prepare` (commit/tag/push) and `publish` may write.
  for (const job of ['prepare', 'publish']) {
    const start = release.indexOf(`\n  ${job}:`);
    const from = start + job.length + 4;
    const next = release.slice(from).search(/^  [\w-]+:$/m);
    assert.match(release.slice(start, next < 0 ? undefined : from + next), /permissions:\n      contents: write/);
  }
  assert.doesNotMatch(release, /--force|\+refs|push -f/);
  assert.ok(ci.indexOf('- run: npm run build') < ci.indexOf('- run: npm run test:e2e'));
  assert.equal((release.match(/contents: write/g) ?? []).length, 2);
  assert.doesNotMatch(ci, /contents: write/);
  assert.match(release, /^permissions:\n  contents: read$/m);
  assert.match(ci, /^permissions:\n  contents: read$/m);
  assert.doesNotMatch(release, /path: release\/\*|release upload.*release\/\*|continue-on-error/);
  const selected = (workflow: string) => [...workflow.matchAll(/^\s+tests\/([\w-]+\.test\.ts)$/gm)]
    .map(match => match[1]).sort();
  assert.deepEqual(selected(release), [], 'The Windows test list lives only in ci.yml');
  // A new test must get an explicit portability decision, never a silent omission.
  const linuxOnly = [
    'auth.test.ts', 'db-config.test.ts', 'runner.test.ts', 'runner-solutions.test.ts',
    'content-solutions.test.ts', 'services-path-identity.test.ts', 'portable-packaging.test.ts',
    'supervisor-launch.test.ts',
    // Linux-only on purpose: they assert POSIX file modes (0o600/0o700) or
    // umask-derived modes (0o755/0o644) that Windows stat never reports.
    'runner-unavailable.test.ts', 'sqlite-migration.test.ts',
  ];
  const classified = [...selected(ci), ...linuxOnly].sort();
  assert.equal(new Set(classified).size, classified.length, 'Duplicate or POSIX-only Windows test');
  const allTests = (await readdir(new URL('.', import.meta.url))).filter(name => name.endsWith('.test.ts')).sort();
  assert.deepEqual(classified, allTests, 'Classify every new unit test for Windows or Linux-only coverage');
  for (const workflow of [ci, release]) {
    for (const match of workflow.matchAll(/uses: ([^\s#]+)/g))
      if (!match[1].startsWith('./')) assert.match(match[1], /@[a-f0-9]{40}$/);
    for (const match of workflow.matchAll(/^\s+tests\/([\w-]+\.test\.ts)$/gm))
      await accessTest(match[1]);
  }
});

async function accessTest(name: string) {
  assert.ok((await readFile(new URL(name, import.meta.url), 'utf8')).length > 0, `Workflow test file must exist: ${name}`);
}
