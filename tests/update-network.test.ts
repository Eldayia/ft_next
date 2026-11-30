import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Readable} from 'node:stream';
import {createHash} from 'node:crypto';
import {mkdtemp, readFile, rm, stat} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createUpdateNetwork, parseUpdateManifest, type NetworkResponse, type NetworkTransport, type UpdateManifest} from '../src/server/update-service.js';

const payload = Buffer.from('a bounded archive fixture');
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const manifest: UpdateManifest = {
  schema: 1, repository: 'Eldayia/ft_next', version: '0.2.0', tag: 'v0.2.0', commit: 'a'.repeat(40),
  minUpdaterProtocol: 1, stateCompatibility: 1, serviceFingerprint: 'b'.repeat(64),
  artifacts: [{platform: 'linux-x64', filename: 'Ft_Next-v0.2.0-linux-x64.update.gz', format: 'ftnext-gzip-v1',
    bytes: payload.length, sha256: sha(payload), expandedBytes: 100, entries: 2, nodeVersion: 'v22.18.0'}],
};
const asset = (name: string) => `https://github.com/Eldayia/ft_next/releases/download/v0.2.0/${name}`;
function response(data: Buffer | string, status = 200, headers: NetworkResponse['headers'] = {}): NetworkResponse {
  const body = Readable.from([Buffer.from(data)]);
  return {status, headers, body, destroy: () => { body.destroy(); }};
}
function releaseMetadata(m = manifest) {
  const metadata = Buffer.from(JSON.stringify(m));
  return {metadata, release: {
    draft: false, prerelease: false, tag_name: 'v0.2.0', html_url: 'https://github.com/Eldayia/ft_next/releases/tag/v0.2.0',
    assets: [
      {name: 'update-manifest.json', size: metadata.length, digest: `sha256:${sha(metadata)}`, browser_download_url: asset('update-manifest.json')},
      {name: m.artifacts[0].filename, size: payload.length, digest: null, browser_download_url: asset(m.artifacts[0].filename)},
    ],
  }};
}
test('manifest: exact schema, repository/tag/name/platform uniqueness, safe integers and bounds', () => {
  assert.deepEqual(parseUpdateManifest(manifest), manifest);
  for (const patch of [
    {schema: 2}, {repository: 'evil/ft_next'}, {tag: '0.2.0'}, {version: '9007199254740992.0.0'},
    {commit: 'oops'}, {stateCompatibility: 2}, {minUpdaterProtocol: 2}, {url: 'https://evil/'},
    {artifacts: [...manifest.artifacts, ...manifest.artifacts]},
    {artifacts: [{...manifest.artifacts[0], bytes: 512 * 1024 * 1024 + 1}]},
    {artifacts: [{...manifest.artifacts[0], filename: '../archive.gz'}]},
    {artifacts: [{...manifest.artifacts[0], sha256: 'z'.repeat(64)}]},
    {artifacts: [{...manifest.artifacts[0], entries: -1}]},
  ]) assert.throws(() => parseUpdateManifest({...manifest, ...patch}), /INVALID_MANIFEST/);
});
test('metadata: fixed repository API, exact asset names, nullable GitHub digest and manifest digest verification', async () => {
  const {release, metadata} = releaseMetadata();
  const calls: string[] = [];
  const network = createUpdateNetwork(async url => {
    calls.push(url);
    return response(url.endsWith('/latest') ? JSON.stringify(release) : metadata);
  });
  const result = await network.latest();
  assert.deepEqual(result.manifest, manifest);
  assert.deepEqual(calls, [
    'https://api.github.com/repos/Eldayia/ft_next/releases/latest', asset('update-manifest.json'),
  ]);
  for (const changed of [
    {...release, html_url: 'https://github.com/Evil/ft_next/releases/tag/v0.2.0'},
    {...release, tag_name: 'v0.2.0-beta'},
    {...release, draft: true},
    {...release, assets: release.assets.map(a => ({...a, browser_download_url: 'https://127.0.0.1/private'}))},
    {...release, assets: release.assets.map(a => ({...a, digest: `sha256:${'0'.repeat(64)}`}))},
  ]) {
    await assert.rejects(createUpdateNetwork(async url => response(url.endsWith('/latest') ? JSON.stringify(changed) : metadata)).latest());
  }
});
test('macOS: separate single-platform manifest, historical update-manifest.json never read', async () => {
  const mac: UpdateManifest = {...manifest, artifacts: [{...manifest.artifacts[0], platform: 'darwin-arm64',
    filename: 'Ft_Next-v0.2.0-darwin-arm64.update.gz'}]};
  assert.deepEqual(parseUpdateManifest(mac), mac);
  assert.throws(() => parseUpdateManifest({...mac, artifacts: [{...mac.artifacts[0], platform: 'darwin-x64',
    filename: 'Ft_Next-v0.2.0-darwin-x64.update.gz'}]}), /INVALID_MANIFEST/);
  assert.throws(() => parseUpdateManifest({...mac, artifacts: [{...mac.artifacts[0], filename: 'Ft_Next-v0.2.0-linux-x64.update.gz'}]}), /INVALID_MANIFEST/);
  const metadata = Buffer.from(JSON.stringify(mac));
  const legacy = Buffer.from(JSON.stringify(manifest));
  const release = {
    draft: false, prerelease: false, tag_name: 'v0.2.0', html_url: 'https://github.com/Eldayia/ft_next/releases/tag/v0.2.0',
    assets: [
      {name: 'update-manifest.json', size: legacy.length, digest: `sha256:${sha(legacy)}`, browser_download_url: asset('update-manifest.json')},
      {name: 'update-manifest-darwin-arm64.json', size: metadata.length, digest: `sha256:${sha(metadata)}`,
        browser_download_url: asset('update-manifest-darwin-arm64.json')},
      {name: mac.artifacts[0].filename, size: payload.length, digest: null, browser_download_url: asset(mac.artifacts[0].filename)},
    ],
  };
  const calls: string[] = [];
  const network = createUpdateNetwork(async url => {
    calls.push(url);
    return response(url.endsWith('/latest') ? JSON.stringify(release) : url.endsWith('/update-manifest.json') ? legacy : metadata);
  });
  assert.deepEqual((await network.latest('darwin-arm64')).manifest, mac);
  assert.deepEqual(calls, ['https://api.github.com/repos/Eldayia/ft_next/releases/latest', asset('update-manifest-darwin-arm64.json')]);
  // A release without the macOS manifest is unusable for macOS, not a fallback to the historical file.
  const without = {...release, assets: release.assets.filter(a => a.name !== 'update-manifest-darwin-arm64.json')};
  await assert.rejects(createUpdateNetwork(async url => response(url.endsWith('/latest') ? JSON.stringify(without) : legacy)).latest('darwin-arm64'),
    /INVALID_METADATA/);
});
test('download: streaming, exact signed release-assets redirect, size/hash, exclusive output and cleanup', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ft-update-net-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const file = path.join(dir, 'archive');
  const calls: string[] = [], progress: number[] = [];
  const network = createUpdateNetwork(async url => {
    calls.push(url);
    return url.startsWith('https://github.com/') ? response('', 302, {location: 'https://release-assets.githubusercontent.com/github-production-release-asset/test?sig=bounded'}) :
      response(payload, 200, {'content-length': String(payload.length)});
  });
  await network.download(manifest, manifest.artifacts[0], file, async bytes => { progress.push(bytes); });
  assert.deepEqual(await readFile(file), payload);
  assert.equal(calls.length, 2);
  assert.deepEqual(progress, [payload.length]);
  await assert.rejects(network.download(manifest, manifest.artifacts[0], file), /EEXIST/);
  assert.deepEqual(await readFile(file), payload);
  if (process.platform !== 'win32') assert.equal((await stat(file)).mode & 0o777, 0o600);
});
test('download rejects every unapproved redirect hop, non-HTTPS, userinfo, ports, foreign GitHub paths and loops', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ft-update-redirect-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const invalid = [
    'http://release-assets.githubusercontent.com/a', 'https://127.0.0.1/a', 'https://localhost/a',
    'https://release-assets.githubusercontent.com.evil.test/a', 'https://evil.release-assets.githubusercontent.com/a',
    'https://user@release-assets.githubusercontent.com/a', 'https://release-assets.githubusercontent.com:8443/a',
    'https://github.com/Evil/repo/releases/download/v0.2.0/archive', 'file:///etc/passwd',
  ];
  for (const [i, location] of invalid.entries()) {
    let calls = 0;
    const network = createUpdateNetwork(async () => { calls++; return response('', 302, {location}); });
    const file = path.join(dir, String(i));
    await assert.rejects(network.download(manifest, manifest.artifacts[0], file), /UNSAFE_DOWNLOAD_URL/);
    assert.equal(calls, 1, location);
    await assert.rejects(stat(file), /ENOENT/);
  }
  let calls = 0;
  const loop = createUpdateNetwork(async () => { calls++; return response('', 302, {location: 'https://release-assets.githubusercontent.com/a'}); });
  await assert.rejects(loop.download(manifest, manifest.artifacts[0], path.join(dir, 'loop')), /UNSAFE_DOWNLOAD_URL/);
  assert.equal(calls, 4);
});
test('streamed size limits, truncated responses, wrong hashes, HTTP errors and encoded bodies fail closed', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ft-update-corrupt-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const transports: NetworkTransport[] = [
    async () => response(Buffer.alloc(payload.length + 1)),
    async () => response(payload.subarray(1)),
    async () => response(Buffer.alloc(payload.length, 42)),
    async () => response('', 403),
    async () => response(payload, 200, {'content-length': String(payload.length + 1)}),
    async () => response(payload, 200, {'content-encoding': 'gzip'}),
  ];
  for (const [i, transport] of transports.entries()) {
    const file = path.join(dir, String(i));
    await assert.rejects(createUpdateNetwork(transport).download(manifest, manifest.artifacts[0], file));
    await assert.rejects(stat(file), /ENOENT/);
  }
  await assert.rejects(createUpdateNetwork(async () => response(' '.repeat(256 * 1024 + 1))).latest(), /DOWNLOAD_SIZE_MISMATCH/);
});
test('total deadline aborts a stalled stream and removes the exclusive partial archive', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ft-update-timeout-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  let aborted = false;
  const network = createUpdateNetwork(async (_url, signal) => {
    const body = new Readable({read() {}});
    signal.addEventListener('abort', () => { aborted = true; body.destroy(new Error('aborted')); }, {once: true});
    return {status: 200, headers: {}, body, destroy: () => { body.destroy(); }};
  }, 20);
  const file = path.join(dir, 'timeout');
  await assert.rejects(network.download(manifest, manifest.artifacts[0], file), /DOWNLOAD_TIMEOUT/);
  assert.equal(aborted, true);
  await assert.rejects(stat(file), /ENOENT/);
});
