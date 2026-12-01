import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {access, chmod, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile} from 'node:fs/promises';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import os from 'node:os';
import path from 'node:path';
import {readMetadata} from './assemble-release.mjs';
import {extractPortable} from './portable-archive.mjs';
import {COMPILED_RUNTIME_FILES} from './update-bundle.mjs';

export {extractPortable};

const exec = promisify(execFile);
function check(condition, message) {
  if (!condition) throw new Error(message);
}
const powershell = () => path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
// Evaluated by the payload's own Node with an empty PATH and no loader. Node's
// parser lists the bundle's imports without running it: the supervisor must
// start dist/server/index.js directly, and every imported package must resolve
// inside the payload. The legacy tsx loader is shipped for the old updater only.
const COMPILED_SERVER_PROBE = [
  'import assert from "node:assert/strict";',
  'import {existsSync, readFileSync, realpathSync} from "node:fs";',
  'import {SourceTextModule} from "node:vm";',
  'import path from "node:path";',
  'import {fileURLToPath, pathToFileURL} from "node:url";',
  'import {buildSupervisorArguments} from "./scripts/supervisor.mjs";',
  'const root = process.cwd(), entry = path.join(root, "dist", "server", "index.js");',
  'const argumentsFor = name => buildSupervisorArguments(root, name);',
  'assert.deepEqual(argumentsFor("server"), [entry], "supervisor must start dist/server/index.js directly");',
  'assert.ok(!argumentsFor("services").some(argument => /tsx|--import/.test(argument)), "services must not load the legacy tsx loader");',
  'const bundle = pathToFileURL(entry).href, inside = pathToFileURL(realpathSync(root) + path.sep).href;',
  'const module = new SourceTextModule(readFileSync(entry, "utf8"), {identifier: bundle});',
  'const externals = [...new Set(module.dependencySpecifiers.filter(specifier => !specifier.startsWith("node:")))];',
  'assert.ok(externals.length > 0, "compiled server imports no external package");',
  'for (const specifier of externals) {',
  '  assert.ok(!/^(?:tsx|esbuild|@esbuild\\/)/.test(specifier), `compiled server depends on the legacy loader: ${specifier}`);',
  '  const resolved = specifier.startsWith(".") ? new URL(specifier, bundle).href : import.meta.resolve(specifier);',
  '  const location = fileURLToPath(resolved);',
  '  assert.ok(existsSync(location), `${specifier} is missing from the payload: ${resolved}`);',
  '  assert.ok(pathToFileURL(realpathSync(location)).href.startsWith(inside), `${specifier} resolves outside the payload: ${resolved}`);',
  '}',
  'console.log(JSON.stringify({compiledServer: entry, supervisorArguments: {server: argumentsFor("server"), services: argumentsFor("services")}, externals, path: process.env.PATH}));',
].join('\n');
export async function verifyCompiledRuntime({payload, node, env}) {
  const file = relative => path.join(payload, ...relative.split('/'));
  // The legacy loader and driver remain for the old updater; the compiled runtime is new.
  for (const name of ['node_modules/tsx/dist/loader.mjs', 'node_modules/tsx/package.json', 'node_modules/pg/package.json',
    ...COMPILED_RUNTIME_FILES])
    await access(file(name));
  const entry = file('dist/server/index.js');
  const stat = await lstat(entry);
  check(stat.isFile() && !stat.isSymbolicLink() && stat.size > 0, 'Compiled server bundle missing or empty');
  const result = await exec(node, ['--experimental-vm-modules', '--input-type=module', '--eval', COMPILED_SERVER_PROBE], {
    cwd: payload, env, timeout: 60_000, maxBuffer: 4 * 1024 ** 2,
  });
  process.stdout.write(result.stdout);
  return JSON.parse(result.stdout);
}
export function windowsSetupArguments({target, logFile}) {
  check(typeof target === 'string' && path.isAbsolute(target) &&
    typeof logFile === 'string' && path.isAbsolute(logFile), 'Absolute setup target and log file required');
  return [
    '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/SP-',
    `/DIR=${target}`, '/NOSHORTCUTS', `/LOG=${logFile}`,
  ];
}

async function assertExcluded(payload, installed = false) {
  for (const relative of [...(installed ? [] : ['.local']), '.git', '.github', '.npmrc', '.env', 'tests', 'release', 'scripts/package-linux.mjs', 'scripts/package-windows.mjs', 'scripts/package-macos.mjs', 'scripts/build-server.mjs']) {
    await lstat(path.join(payload, relative)).then(() => { throw new Error(`Excluded source shipped: ${relative}`); }, error => {
      if (error.code !== 'ENOENT') throw error;
    });
  }
  const pkg = JSON.parse(await readFile(path.join(payload, 'package.json'), 'utf8'));
  for (const dependency of Object.keys(pkg.devDependencies ?? {})) {
    if (pkg.dependencies?.[dependency]) continue;
    await lstat(path.join(payload, 'node_modules', ...dependency.split('/'))).then(() => {
      throw new Error(`Development dependency shipped: ${dependency}`);
    }, error => { if (error.code !== 'ENOENT') throw error; });
  }
  const lock = JSON.parse(await readFile(path.join(payload, 'package-lock.json'), 'utf8'));
  check(lock.packages && typeof lock.packages === 'object', 'Missing npm lockfile package table');
  for (const [relative, metadata] of Object.entries(lock.packages)) {
    if (!relative || metadata.dev !== true) continue;
    check(relative.startsWith('node_modules/') && !/[\\:]/.test(relative) &&
      relative.split('/').every(part => part && part !== '.' && part !== '..'), 'Unsafe npm lockfile path');
    await lstat(path.join(payload, ...relative.split('/'))).then(() => {
      throw new Error(`Development dependency shipped: ${relative}`);
    }, error => { if (error.code !== 'ENOENT') throw error; });
  }
  async function visit(directory) {
    for (const entry of await readdir(directory, {withFileTypes: true})) {
      const full = path.join(directory, entry.name);
      if (installed && directory === payload && entry.name === '.local') continue;
      check(!/^(\.local|\.git|\.npmrc|\.env(?:\..*)?)$/i.test(entry.name) &&
        !(entry.name === '.bin' && path.basename(directory) === 'node_modules') &&
        !entry.isSymbolicLink(), `Excluded state or link shipped: ${full}`);
      if (entry.isDirectory()) await visit(full);
    }
  }
  await visit(payload);
}

async function isolatedEnvironment(work, runtimeOnly) {
  const env = {};
  for (const key of ['SystemRoot', 'WINDIR', 'COMSPEC', 'PATHEXT'])
    if (process.env[key]) env[key] = process.env[key];
  for (const [key, subdirectory] of Object.entries({
    // Windows initialises USERPROFILE\AppData for any child process; keep that
    // profile separate so HOME stays an exact pollution probe.
    HOME: 'home', USERPROFILE: 'userprofile', APPDATA: 'appdata', LOCALAPPDATA: 'localappdata',
    XDG_DATA_HOME: 'data', XDG_CONFIG_HOME: 'config', XDG_CACHE_HOME: 'cache', TMPDIR: 'tmp', TEMP: 'tmp', TMP: 'tmp',
  })) {
    env[key] = path.join(work, subdirectory);
    await mkdir(env[key], {recursive: true});
  }
  env.FT_NEXT_UPDATE_CHECK = '0';
  env.PATH = '';
  if (!runtimeOnly && (process.platform === 'linux' || process.platform === 'darwin')) {
    const blocked = path.join(work, 'blocked commands');
    await mkdir(blocked, {recursive: true});
    for (const command of ['node', 'npm', 'npx', 'podman', 'curl', 'wget']) {
      const file = path.join(blocked, command);
      await writeFile(file, `#!/bin/sh\necho "Forbidden smoke command: ${command}" >&2\nexit 97\n`);
      await chmod(file, 0o755);
    }
    env.PATH = `${blocked}:/usr/bin:/bin`;
  }
  return env;
}

export async function smokePayload({payload, meta, work, installed = false, bundle = false}) {
  const release = JSON.parse(await readFile(path.join(payload, 'release.json'), 'utf8'));
  check(release.name === 'Ft_Next' && release.version === meta.version && release.platform === meta.platform &&
    release.node === meta.nodeVersion && release.updaterProtocol === 1 && release.stateCompatibility === 1 &&
    release.serviceFingerprint === meta.serviceFingerprint && /^[a-f0-9]{64}$/.test(release.nodeArchiveSha256), 'Embedded release identity mismatch');
  await assertExcluded(payload, installed);
  for (const name of [
    ...(bundle ? [] : ['install.sh', 'Install-Ft_Next.cmd', 'Install-Ft_Next.ps1', 'scripts/install-managed.mjs', 'bootstrap.mjs']),
    'scripts/update-bundle.mjs', 'scripts/update-core.mjs',
    'scripts/update-helper.mjs', 'scripts/supervisor.mjs', 'scripts/podman-target.mjs',
    ...COMPILED_RUNTIME_FILES,
  ])
    await access(path.join(payload, name));
  const node = path.join(payload, 'runtime', ...(meta.platform === 'win32-x64' ? ['node.exe'] : ['bin', 'node']));
  // The packaged runtime first: the supervisor starts the compiled server directly.
  await verifyCompiledRuntime({payload, node, env: await isolatedEnvironment(path.join(work, 'compiled environment'), true)});
  // No launchers, server, services or application-local state are touched.
  // A completely empty PATH proves imports use this payload's Node and tsx, which
  // the old updater still requires and the compiled runtime never loads.
  const probe = [
    'import assert from "node:assert/strict";',
    'import {readFileSync} from "node:fs";',
    'import {seed,recommend} from "./src/core/engine.ts";',
    'import {startSession} from "./src/core/sessions.ts";',
    'import {exercises} from "./content/exercises.ts";',
    'import {exportFile,importedState} from "./src/server/backup.ts";',
    'import {serviceFingerprint} from "./scripts/update-core.mjs";',
    'import express from "express"; import pg from "pg"; import React from "react";',
    'const release=JSON.parse(readFileSync("./release.json","utf8"));',
    'assert.equal(process.version,release.node); assert.equal(process.env.PATH,"");',
    'assert.equal(await serviceFingerprint(process.cwd()),release.serviceFingerprint);',
    'const state=seed(); assert.ok(exercises.length>0); assert.ok(recommend(state).exerciseId);',
    'assert.ok(startSession(state,"sprint").exerciseIds.length>=3);',
    'assert.equal(importedState(exportFile("smoke",state)).schemaVersion,state.schemaVersion);',
    'assert.equal(typeof express,"function"); assert.equal(typeof pg.Pool,"function"); assert.equal(typeof React.createElement,"function");',
    'console.log(JSON.stringify({runtime:process.execPath,node:process.version,version:release.version,platform:release.platform,applicationImports:"ok",path:process.env.PATH}));',
  ].join('\n');
  const result = await exec(node, ['--import', './node_modules/tsx/dist/loader.mjs', '--input-type=module', '--eval', probe], {
    cwd: payload, env: await isolatedEnvironment(path.join(work, 'runtime environment'), true),
    timeout: 60_000, maxBuffer: 4 * 1024 ** 2,
  });
  process.stdout.write(result.stdout);
  await assertExcluded(payload, installed);
  if (installed) {
    assert.deepEqual((await readdir(path.join(payload, '.local'))).sort(), ['installation.json']);
    const installation = JSON.parse(await readFile(path.join(payload, '.local', 'installation.json'), 'utf8'));
    check(installation.schema === 1 && installation.mode === 'installed' &&
      installation.platform === meta.platform && installation.updaterProtocol === 1, 'Managed installation marker mismatch');
  }
}

async function smokeInstallation({directory, names, meta, work}) {
  const target = path.join(work, 'installation hors ligne é');
  const env = await isolatedEnvironment(path.join(work, 'installer environment'), false);
  const installer = path.join(directory, names.installer);
  let result;
  let userLocations;
  let shortcutsBefore;
  let logsBefore;
  const optionalRead = file => readFile(file).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
  const optionalList = directory => readdir(directory).then(names => names.sort()).catch(error => {
    if (error.code === 'ENOENT') return null; throw error;
  });
  if (meta.platform !== 'win32-x64') {
    result = await exec('/bin/sh', [installer, '--target', target, '--no-shortcuts'], {env, timeout: 120_000, maxBuffer: 8 * 1024 ** 2});
  } else {
    // Windows known folders ignore HOME/APPDATA environment overrides. Audit
    // the real shortcut/log destinations too, rather than claiming isolation.
    check(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted' &&
      process.env.RUNNER_OS === 'Windows', 'Windows setup smoke requires an ephemeral GitHub-hosted Windows runner');
    userLocations = JSON.parse((await exec(powershell(), ['-NoProfile', '-NonInteractive', '-Command', [
      '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
      '$folders = @{}',
      'foreach ($name in @("LocalApplicationData", "DesktopDirectory", "Programs")) { $folders[$name] = [Environment]::GetFolderPath($name) }',
      '$folders | ConvertTo-Json -Compress',
    ].join('; ')])).stdout);
    check(Object.values(userLocations).every(value => typeof value === 'string' && path.isAbsolute(value)), 'Cannot resolve real Windows user folders');
    shortcutsBefore = await Promise.all(['DesktopDirectory', 'Programs'].map(key => optionalRead(path.join(userLocations[key], 'Ft_Next.lnk'))));
    logsBefore = await optionalList(path.join(userLocations.LocalApplicationData, 'Ft_Next-InstallerLogs'));
    const setupLog = path.join(work, 'setup.log');
    try {
      result = await exec(installer, windowsSetupArguments({target, logFile: setupLog}),
        {env, timeout: 180_000, maxBuffer: 8 * 1024 ** 2});
    } catch (error) {
      const log = await optionalRead(setupLog);
      if (log) process.stderr.write(log.toString('utf8'));
      throw error;
    }
  }
  process.stdout.write(result.stdout);
  await smokePayload({payload: target, meta, work: path.join(work, 'installed probe'), installed: true});
  // Windows initialises per-user OS folders for any child process (profile
  // AppData, Microsoft\…). Tolerate exactly those top-level entries on Windows;
  // everything else, and anything named Ft_Next at any depth, is pollution.
  // macOS frameworks may likewise create HOME/Library for any process.
  const osEntries = process.platform === 'win32'
    ? {USERPROFILE: ['AppData'], APPDATA: ['Microsoft'], LOCALAPPDATA: ['Microsoft']}
    : process.platform === 'darwin' ? {HOME: ['Library']} : {};
  for (const key of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'XDG_DATA_HOME', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME']) {
    const tree = await readdir(env[key], {recursive: true});
    const message = `Offline installer polluted ${key} (${env[key]}):\n${tree.join('\n') || '(empty)'}`;
    const allowed = osEntries[key] ?? [];
    assert.ok((await readdir(env[key])).every(name => allowed.includes(name)), message);
    assert.ok(!tree.some(entry => /ft[\s_-]?next/i.test(path.basename(entry))), message);
  }
  if (userLocations) {
    assert.deepEqual(await Promise.all(['DesktopDirectory', 'Programs'].map(key => optionalRead(path.join(userLocations[key], 'Ft_Next.lnk')))),
      shortcutsBefore, 'Silent no-shortcuts install changed real Windows shortcuts');
    assert.deepEqual(await optionalList(path.join(userLocations.LocalApplicationData, 'Ft_Next-InstallerLogs')),
      logsBefore, 'Smoke diagnostics leaked into real Windows LocalAppData');
  }
  console.log(`Offline installation smoke passed: ${target}`);
}

async function main() {
  const args = process.argv.slice(2);
  check(args.length === 2 && args[0] === '--metadata-dir' && args[1], 'Usage: node scripts/smoke-release.mjs --metadata-dir DIR');
  const input = await readMetadata(path.resolve(args[1]));
  check(input.meta.platform === `${process.platform}-${process.arch}`, 'Smoke must run on the native target platform');
  // Resolved: macOS tmpdir is under the /var -> /private/var link, refused by tree checks.
  const work = await mkdtemp(path.join(await realpath(os.tmpdir()), 'Ft Next smoke espaces é '));
  try {
    const extracted = path.join(work, 'archive extraite');
    await mkdir(extracted);
    const payload = await extractPortable({archive: path.join(input.directory, input.names.portable),
      destination: extracted, platform: input.meta.platform});
    await smokePayload({payload, meta: input.meta, work});
    const {extractUpdateBundle} = await import('./update-bundle.mjs');
    const stage = path.join(work, 'bundle extrait é');
    const bundle = await extractUpdateBundle({
      archive: path.join(input.directory, input.names.bundle), stageRoot: stage,
      expected: {version: input.meta.version, platform: input.meta.platform},
    });
    check(bundle.expandedBytes === input.meta.artifact.expandedBytes &&
      bundle.entries === input.meta.artifact.entries, 'Extracted update bundle limits mismatch');
    await smokePayload({payload: stage, meta: input.meta, work: path.join(work, 'update bundle probe'), bundle: true});
    await smokeInstallation({...input, work});
    console.log(`Native ${input.meta.platform} payload and offline installer passed; Podman VM/runner NOT tested by this smoke.`);
  } finally { await rm(work, {recursive: true, force: true}); }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  await main().catch(error => { console.error(error); process.exitCode = 1; });
