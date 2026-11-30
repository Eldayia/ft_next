import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {constants, createReadStream} from 'node:fs';
import {appendFile, chmod, copyFile, lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import os from 'node:os';
import path from 'node:path';
import {extractPortable} from './portable-archive.mjs';

const exec = promisify(execFile);
export const PLATFORMS = ['linux-x64', 'win32-x64', 'darwin-arm64'];
// Updaters up to 0.4.0 reject update-manifest.json when it lists anything but
// the two historical platforms: it stays exactly Linux + Windows, and each later
// platform publishes its own single-artifact manifest (same schema).
export const MANIFESTS = Object.freeze([
  Object.freeze({filename: 'update-manifest.json', platforms: Object.freeze(['linux-x64', 'win32-x64'])}),
  Object.freeze({filename: 'update-manifest-darwin-arm64.json', platforms: Object.freeze(['darwin-arm64'])}),
]);
const posix = platform => platform !== 'win32-x64';
const REPOSITORY = 'Eldayia/ft_next';
const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const SHA256 = /^[a-f0-9]{64}$/;
const COMMIT = /^[a-f0-9]{40}$/;
const NODE = 'v22.23.5';
const repo = fileURLToPath(new URL('..', import.meta.url));

function check(condition, message) {
  if (!condition) throw new Error(message);
}
export function releaseNames(version, platform) {
  check(typeof version === 'string' && version.trim() === version && VERSION.test(version) &&
    version.split('.').every(part => Number.isSafeInteger(Number(part))), 'Invalid stable version');
  check(PLATFORMS.includes(platform), 'Unknown platform');
  const base = `Ft_Next-v${version}-${platform}`;
  return {
    metadata: `${platform}-metadata.json`,
    portable: `${base}.${posix(platform) ? 'tar.gz' : 'zip'}`,
    bundle: `${base}.update.gz`,
    installer: `${base}${posix(platform) ? '-install.run' : '-setup.exe'}`,
  };
}
export async function fileDigest(filename) {
  const stat = await lstat(filename);
  check(stat.isFile() && !stat.isSymbolicLink() && stat.size > 0, `Not a nonempty regular file: ${filename}`);
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filename)) hash.update(chunk);
  return {bytes: stat.size, sha256: hash.digest('hex')};
}
function keys(value, names, label) {
  check(value && typeof value === 'object' && !Array.isArray(value), `Invalid ${label}`);
  assert.deepEqual(Object.keys(value).sort(), [...names].sort(), `Unexpected ${label} keys`);
}
export async function readMetadata(directory) {
  const entries = await readdir(directory);
  const files = entries.filter(name => name.endsWith('-metadata.json'));
  check(files.length === 1, 'Exactly one platform metadata file is required per directory');
  const filename = path.join(directory, files[0]);
  await fileDigest(filename);
  const meta = JSON.parse(await readFile(filename, 'utf8'));
  keys(meta, ['schema', 'version', 'platform', 'nodeVersion', 'serviceFingerprint', 'artifact', 'portable'], 'metadata');
  check(meta.schema === 1, 'Invalid metadata schema');
  const names = releaseNames(meta.version, meta.platform);
  check(files[0] === names.metadata, 'Incorrect metadata filename');
  check(meta.nodeVersion === NODE, 'Unexpected embedded Node version');
  check(typeof meta.serviceFingerprint === 'string' && meta.serviceFingerprint.length === 64 &&
    SHA256.test(meta.serviceFingerprint), 'Invalid service fingerprint');
  keys(meta.artifact, ['platform', 'filename', 'format', 'bytes', 'sha256', 'expandedBytes', 'entries', 'nodeVersion'], 'artifact');
  keys(meta.portable, ['filename', 'bytes', 'sha256'], 'portable');
  const artifact = meta.artifact;
  check(artifact.platform === meta.platform && artifact.filename === names.bundle &&
    artifact.nodeVersion === meta.nodeVersion && artifact.format === 'ftnext-gzip-v1', 'Artifact target mismatch');
  check(Number.isSafeInteger(artifact.expandedBytes) && artifact.expandedBytes > 0 &&
    artifact.expandedBytes <= 2 * 1024 ** 3 &&
    Number.isSafeInteger(artifact.entries) && artifact.entries > 0 && artifact.entries <= 50_000, 'Invalid bundle limits');
  check(meta.portable.filename === names.portable, 'Incorrect portable filename');
  for (const record of [artifact, meta.portable]) {
    check(Number.isSafeInteger(record.bytes) && record.bytes > 0 &&
      typeof record.sha256 === 'string' && record.sha256.length === 64 && SHA256.test(record.sha256), 'Invalid asset digest');
    const digest = await fileDigest(path.join(directory, record.filename));
    check(digest.bytes === record.bytes && digest.sha256 === record.sha256, `Asset digest mismatch: ${record.filename}`);
  }
  check(artifact.bytes <= 512 * 1024 ** 2, 'Bundle too large');
  return {meta, names, directory: path.resolve(directory)};
}

export async function assembleRelease({metadataDirs, outputDir, version, commit, expectedCommit}) {
  releaseNames(version, PLATFORMS[0]);
  check(typeof commit === 'string' && commit.length === 40 && COMMIT.test(commit) && commit === expectedCommit, 'Commit identity mismatch');
  check(Array.isArray(metadataDirs) && metadataDirs.length === PLATFORMS.length &&
    new Set(metadataDirs.map(directory => path.resolve(directory))).size === PLATFORMS.length,
  'Exactly one distinct directory per platform required');
  const inputs = await Promise.all(metadataDirs.map(readMetadata));
  const platforms = new Set();
  let fingerprint;
  const assets = [];
  for (const input of inputs) {
    const {meta, names, directory} = input;
    check(!platforms.has(meta.platform), 'Duplicate platform');
    platforms.add(meta.platform);
    check(meta.version === version, 'Metadata version mismatch');
    fingerprint ??= meta.serviceFingerprint;
    check(meta.serviceFingerprint === fingerprint, 'Service fingerprint mismatch');
    // Installables must already have been built AND smoked by their native jobs.
    for (const name of [names.portable, names.bundle, names.installer]) {
      const digest = await fileDigest(path.join(directory, name));
      const record = name === names.bundle ? meta.artifact : name === names.portable ? meta.portable : null;
      if (record) assert.deepEqual(digest, {bytes: record.bytes, sha256: record.sha256}, `Asset changed: ${name}`);
      assets.push({name, source: path.join(directory, name), ...digest});
    }
  }
  check(PLATFORMS.every(platform => platforms.has(platform)), 'Missing platform');
  const manifests = MANIFESTS.map(({filename, platforms: covered}) => ({filename, manifest: {
    schema: 1, repository: REPOSITORY, version, tag: `v${version}`, commit,
    minUpdaterProtocol: 1, stateCompatibility: 1, serviceFingerprint: fingerprint,
    artifacts: covered.map(platform => inputs.find(input => input.meta.platform === platform).meta.artifact),
  }}));
  // Exclusive creation, including empty pre-existing directories: never include stale assets.
  await mkdir(outputDir, {mode: 0o700});
  try {
    for (const asset of assets) {
      await copyFile(asset.source, path.join(outputDir, asset.name), constants.COPYFILE_EXCL);
      assert.deepEqual(await fileDigest(path.join(outputDir, asset.name)), {bytes: asset.bytes, sha256: asset.sha256});
    }
    for (const {filename, manifest} of manifests) {
      const manifestFile = path.join(outputDir, filename);
      await writeFile(manifestFile, JSON.stringify(manifest, null, 2) + '\n', {flag: 'wx'});
      assets.push({name: filename, ...await fileDigest(manifestFile)});
    }
    await writeFile(path.join(outputDir, 'SHA256SUMS'), assets.sort((a, b) => a.name.localeCompare(b.name))
      .map(asset => `${asset.sha256}  ${asset.name}\n`).join(''), {flag: 'wx'});
    return {manifest: manifests[0].manifest, manifests: Object.fromEntries(manifests.map(({filename, manifest}) => [filename, manifest])),
      filenames: [...assets.map(asset => asset.name), 'SHA256SUMS'].sort()};
  } catch (error) {
    // Only this newly-created output belongs to us.
    await rm(outputDir, {recursive: true, force: true});
    throw error;
  }
}

export async function verifyIdentity({version, commit, head, ref, publish, remoteTags}) {
  releaseNames(version, PLATFORMS[0]);
  check(typeof commit === 'string' && commit.length === 40 && COMMIT.test(commit) && commit === head, 'Checkout commit identity mismatch');
  check(typeof ref === 'string' && /^(refs\/heads\/|refs\/tags\/)/.test(ref), 'Invalid release ref');
  if (publish || ref.startsWith('refs/tags/')) {
    check(ref === `refs/tags/v${version}`, 'Stable tag must exactly match package.json.version');
    // Annotated tags resolve through ^{}; lightweight tags resolve directly.
    const entries = remoteTags.trim().split(/\r?\n/).filter(Boolean).map(line => line.split(/\s+/));
    check(entries.every(([sha, name, extra]) => COMMIT.test(sha) && !extra &&
      [ref, `${ref}^{}`].includes(name)), 'Unexpected remote tag response');
    check(entries.filter(([, name]) => name === ref).length === 1 &&
      entries.filter(([, name]) => name === `${ref}^{}`).length <= 1, 'Remote tag missing or duplicated');
    const resolved = entries.find(([, name]) => name === `${ref}^{}`) ?? entries.find(([, name]) => name === ref);
    check(resolved?.[0] === commit, 'Remote tag commit mismatch');
  }
}

export function validateDraft(release, {version, commit, body, filenames}) {
  check(release && release.draft === true && release.prerelease === false && release.tag_name === `v${version}` &&
    release.name === `Ft_Next v${version}` && release.target_commitish === commit &&
    release.body === body && Number.isSafeInteger(release.id) && release.id > 0, 'Refusing published or differently identified release');
  check(Array.isArray(release.assets) && release.assets.every(asset => filenames.includes(asset.name)) &&
    new Set(release.assets.map(asset => asset.name)).size === release.assets.length, 'Unexpected draft assets');
}

// A tag created by the same workflow run is not the triggering ref: the release
// job then passes it explicitly. It is only honoured for a main dispatch and
// only as a stable-looking tag; verifyIdentity still pins it to package.json
// and to the remote tag commit.
export function resolveReleaseRef({releaseRef, githubRef, eventName}) {
  if (!releaseRef || releaseRef === githubRef) return githubRef;
  check(/^refs\/tags\/v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(releaseRef) &&
    githubRef === 'refs/heads/main' && eventName === 'workflow_dispatch', 'Unauthorized release ref override');
  return releaseRef;
}

async function guard() {
  const {version} = JSON.parse(await readFile(path.join(repo, 'package.json'), 'utf8'));
  const commit = process.env.RELEASE_COMMIT;
  const ref = resolveReleaseRef({releaseRef: process.env.RELEASE_REF, githubRef: process.env.GITHUB_REF,
    eventName: process.env.GITHUB_EVENT_NAME});
  const publish = process.env.PUBLISH_REQUESTED;
  check(publish === 'true' || publish === 'false', 'PUBLISH_REQUESTED must be true or false');
  const {stdout} = await exec('git', ['rev-parse', 'HEAD'], {cwd: repo});
  let remoteTags = '';
  if (publish === 'true' || ref?.startsWith('refs/tags/')) {
    check(ref === `refs/tags/v${version}`, 'Stable tag must exactly match package.json.version');
    remoteTags = (await exec('git', ['ls-remote', '--exit-code', '--tags', 'origin', ref, `${ref}^{}`], {cwd: repo})).stdout;
  }
  await verifyIdentity({version, commit, head: stdout.trim(), ref, publish: publish === 'true', remoteTags});
  if (process.env.OUTPUT_DIR) {
    await lstat(path.resolve(process.env.OUTPUT_DIR)).then(() => {
      throw new Error('Packaging output directory must not exist');
    }, error => { if (error.code !== 'ENOENT') throw error; });
  }
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `version=${version}\n`);
  console.log(`Validated ${ref} at ${commit}; package ${version}; publication ${publish}.`);
  return {version, commit};
}

export async function buildInstaller(directory) {
  const {meta, names} = await readMetadata(directory);
  check(meta.platform === `${process.platform}-${process.arch}`, 'Native installer build required');
  const destination = path.join(directory, names.installer);
  await lstat(destination).then(() => { throw new Error('Installer output already exists'); }, error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (posix(meta.platform)) {
    const header = Buffer.from([
      '#!/bin/sh', 'set -eu', 'umask 077',
      'work=$(mktemp -d "${TMPDIR:-/tmp}/ft-next-offline.XXXXXX")',
      'trap \'rm -rf "$work"\' EXIT HUP INT TERM',
      'line=$(awk \'/^__FT_NEXT_PAYLOAD__$/ {print NR + 1; exit}\' "$0")',
      'test -n "$line"',
      'tail -n +"$line" "$0" | tar -xz -C "$work"',
      '"$work/Ft_Next/install.sh" "$@"',
      'exit 0', '__FT_NEXT_PAYLOAD__', '',
    ].join('\n'));
    await writeFile(destination, Buffer.concat([header, await readFile(path.join(directory, names.portable))]), {flag: 'wx', mode: 0o755});
    await chmod(destination, 0o755);
  } else {
    check(process.env.ISCC_PATH && path.isAbsolute(process.env.ISCC_PATH), 'ISCC_PATH must identify the preinstalled Inno Setup compiler');
    const work = await mkdtemp(path.join(os.tmpdir(), 'ft next inno é '));
    try {
      const payload = await extractPortable({archive: path.join(directory, names.portable), destination: work, platform: meta.platform});
      await exec(process.env.ISCC_PATH, [
        `/DPayloadDir=${payload}`, `/DOutputDir=${path.resolve(directory)}`, `/DAppVersion=${meta.version}`,
        path.join(repo, 'scripts', 'windows-installer.iss'),
      ], {cwd: repo, maxBuffer: 8 * 1024 ** 2});
    } finally { await rm(work, {recursive: true, force: true}); }
  }
  await fileDigest(destination);
  console.log(`Built offline installer: ${destination}`);
}

async function publishRelease(directory) {
  const {version, commit} = await guard();
  check(process.env.PUBLISH_REQUESTED === 'true' && process.env.GITHUB_REPOSITORY === REPOSITORY, 'Publication not authorized for this ref/repository');
  const manifests = new Map();
  for (const {filename, platforms: covered} of MANIFESTS) {
    const manifest = JSON.parse(await readFile(path.join(directory, filename), 'utf8'));
    check(manifest.version === version && manifest.commit === commit && manifest.tag === `v${version}` &&
      manifest.repository === REPOSITORY && manifest.schema === 1, 'Assembled manifest identity mismatch');
    keys(manifest, ['schema', 'repository', 'version', 'tag', 'commit', 'minUpdaterProtocol',
      'stateCompatibility', 'serviceFingerprint', 'artifacts'], 'external manifest');
    check(manifest.minUpdaterProtocol === 1 && manifest.stateCompatibility === 1 &&
      typeof manifest.serviceFingerprint === 'string' && manifest.serviceFingerprint.length === 64 &&
      SHA256.test(manifest.serviceFingerprint) && Array.isArray(manifest.artifacts) &&
      manifest.artifacts.length === covered.length &&
      manifest.artifacts.every(artifact => covered.includes(artifact?.platform)), 'Invalid external manifest compatibility');
    manifests.set(filename, manifest);
  }
  check(new Set([...manifests.values()].map(manifest => manifest.serviceFingerprint)).size === 1, 'Manifest fingerprints diverge');
  const filenames = [...PLATFORMS.flatMap(platform => {
    const names = releaseNames(version, platform);
    return [names.portable, names.bundle, names.installer];
  }), ...MANIFESTS.map(({filename}) => filename), 'SHA256SUMS'].sort();
  assert.deepEqual((await readdir(directory)).sort(), filenames, 'Unexpected publication files');
  const expected = new Map();
  const sumLines = (await readFile(path.join(directory, 'SHA256SUMS'), 'utf8')).trimEnd().split('\n');
  check(sumLines.length === filenames.length - 1, 'Incomplete SHA256SUMS');
  for (const line of sumLines) {
    const match = /^([a-f0-9]{64})  ([A-Za-z0-9._-]+)$/.exec(line);
    check(match && filenames.includes(match[2]) && match[2] !== 'SHA256SUMS' && !expected.has(match[2]), 'Invalid SHA256SUMS entry');
    expected.set(match[2], match[1]);
  }
  const local = new Map();
  for (const name of filenames) {
    const digest = await fileDigest(path.join(directory, name));
    check(name === 'SHA256SUMS' || expected.get(name) === digest.sha256, `Checksum mismatch: ${name}`);
    local.set(name, digest);
  }
  for (const {filename, platforms: covered} of MANIFESTS) for (const platform of covered) {
    const matching = manifests.get(filename).artifacts.filter(artifact => artifact.platform === platform);
    check(matching.length === 1, 'Missing or duplicate manifest platform');
    const artifact = matching[0];
    keys(artifact, ['platform', 'filename', 'format', 'bytes', 'sha256', 'expandedBytes', 'entries', 'nodeVersion'], 'external artifact');
    const names = releaseNames(version, platform);
    check(artifact.filename === names.bundle && artifact.format === 'ftnext-gzip-v1' &&
      artifact.nodeVersion === NODE && Number.isSafeInteger(artifact.expandedBytes) &&
      artifact.expandedBytes > 0 && artifact.expandedBytes <= 2 * 1024 ** 3 &&
      Number.isSafeInteger(artifact.entries) && artifact.entries > 0 && artifact.entries <= 50_000, 'Invalid external artifact');
    assert.deepEqual(local.get(artifact.filename), {bytes: artifact.bytes, sha256: artifact.sha256}, 'External artifact digest mismatch');
  }
  const body = `Linux x64, Windows x64 and macOS Apple Silicon (arm64) portable archives, offline installers and update bundles.\n\n<!-- ft-next-release:${commit}:${local.get('update-manifest.json').sha256}:${local.get('SHA256SUMS').sha256} -->`;
  const identity = {version, commit, body, filenames};
  const route = `repos/${REPOSITORY}/releases`;
  const api = async args => JSON.parse((await exec('gh', ['api', ...args], {maxBuffer: 8 * 1024 ** 2})).stdout);
  // The by-tag endpoint is documented for published releases; list with push
  // credentials to find drafts too. Never turn an API/auth/network failure into
  // "release absent", and never omit later pages.
  const pages = await api(['--paginate', '--slurp', `${route}?per_page=100`]);
  check(Array.isArray(pages) && pages.every(Array.isArray), 'Invalid release listing');
  const matching = pages.flat().filter(item => item.tag_name === `v${version}`);
  check(matching.length <= 1, 'Ambiguous release identity');
  let release = matching[0];
  const work = await mkdtemp(path.join(os.tmpdir(), 'ft-next-publication-'));
  try {
    const request = path.join(work, 'request.json');
    if (!release) {
      await writeFile(request, JSON.stringify({tag_name: `v${version}`, target_commitish: commit,
        name: `Ft_Next v${version}`, body, draft: true, prerelease: false}));
      release = await api(['--method', 'POST', route, '--input', request]);
    }
    validateDraft(release, identity);
    if (release.assets.length) {
      const existing = path.join(work, 'existing-draft-assets');
      await mkdir(existing);
      await exec('gh', ['release', 'download', `v${version}`, '--repo', REPOSITORY, '--dir', existing,
        ...release.assets.flatMap(asset => ['--pattern', asset.name])], {maxBuffer: 8 * 1024 ** 2});
      for (const asset of release.assets)
        assert.deepEqual(await fileDigest(path.join(existing, asset.name)), local.get(asset.name), `Existing draft asset differs: ${asset.name}`);
    }
    const missing = filenames.filter(name => !release.assets.some(asset => asset.name === name));
    // Resuming a draft never overwrites bytes, not even with --clobber.
    validateDraft(await api([`${route}/${release.id}`]), identity);
    if (missing.length)
      await exec('gh', ['release', 'upload', `v${version}`, ...missing.map(name => path.resolve(directory, name)),
        '--repo', REPOSITORY], {maxBuffer: 8 * 1024 ** 2});
    release = await api([`${route}/${release.id}`]);
    validateDraft(release, identity);
    assert.deepEqual(release.assets.map(asset => asset.name).sort(), filenames, 'Incomplete uploaded release');
    for (const asset of release.assets) {
      const digest = local.get(asset.name);
      check(asset.size === digest.bytes && (!asset.digest || asset.digest === `sha256:${digest.sha256}`), 'Uploaded asset digest mismatch');
    }
    // Read back uploaded bytes even when the API supplies no digest.
    const downloaded = path.join(work, 'downloaded');
    await mkdir(downloaded);
    await exec('gh', ['release', 'download', `v${version}`, '--repo', REPOSITORY, '--dir', downloaded,
      ...filenames.flatMap(name => ['--pattern', name])], {maxBuffer: 8 * 1024 ** 2});
    for (const name of filenames)
      assert.deepEqual(await fileDigest(path.join(downloaded, name)), local.get(name), `Remote bytes mismatch: ${name}`);
    // A moved/deleted tag between packaging and publication is a hard failure.
    await guard();
    validateDraft(await api([`${route}/${release.id}`]), identity);
    await writeFile(request, JSON.stringify({draft: false}));
    const published = await api(['--method', 'PATCH', `${route}/${release.id}`, '--input', request]);
    check(published.draft === false && published.tag_name === `v${version}`, 'Publication not confirmed');
    console.log(`Published complete release ${published.html_url}`);
  } finally { await rm(work, {recursive: true, force: true}); }
}

function argumentsFor(args) {
  const result = {};
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i], value = args[i + 1];
    check(['--metadata-dir', '--output-dir', '--commit', '--release-dir'].includes(key) && value && !value.startsWith('--'), 'Invalid arguments');
    if (key === '--metadata-dir') (result.metadataDirs ??= []).push(value);
    else {
      check(!(key in result), 'Duplicate argument');
      result[key] = value;
    }
  }
  return result;
}
async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (command === 'guard') { check(!args.length, 'Unexpected guard arguments'); await guard(); return; }
  const options = argumentsFor(args);
  if (command === 'publish') {
    check(options['--release-dir'] && Object.keys(options).length === 1, 'publish requires --release-dir');
    await publishRelease(path.resolve(options['--release-dir'])); return;
  }
  if (command === 'installer') {
    check(options.metadataDirs?.length === 1 && Object.keys(options).length === 1, 'installer requires one --metadata-dir');
    await buildInstaller(options.metadataDirs[0]); return;
  }
  check(command === 'assemble', 'Expected guard, installer, assemble or publish');
  check(Object.keys(options).every(key => ['metadataDirs', '--output-dir', '--commit'].includes(key)), 'Unexpected assemble argument');
  if (options['--commit'] && process.env.RELEASE_COMMIT)
    check(options['--commit'] === process.env.RELEASE_COMMIT, 'Conflicting commit identities');
  const {version} = JSON.parse(await readFile(path.join(repo, 'package.json'), 'utf8'));
  const head = (await exec('git', ['rev-parse', 'HEAD'], {cwd: repo})).stdout.trim();
  check(options['--output-dir'], '--output-dir required');
  const result = await assembleRelease({
    metadataDirs: options.metadataDirs, outputDir: path.resolve(options['--output-dir']),
    version, commit: options['--commit'] ?? process.env.RELEASE_COMMIT, expectedCommit: head,
  });
  console.log(`Assembled ${result.filenames.length} assets for ${result.manifest.tag} at ${head}.`);
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  await main().catch(error => { console.error(error); process.exitCode = 1; });
