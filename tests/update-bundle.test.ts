import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, readFile, rm, symlink, lstat, realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {BUNDLE_MAGIC, BUNDLE_LIMITS, createUpdateBundle, extractUpdateBundle, validateBundlePath, requiredApplicationFiles} from '../scripts/update-bundle.mjs';
import {productionFixtureFiles, rewriteUpdateBundle, writeProductionFixture} from './update-fixture';

// Resolve the real scratch root: macOS exposes its per-user tmpdir under the
// /var -> /private/var link, and assertDirectoryTree refuses any linked
// ancestor of the bundle source or the extraction staging parent.
const temporary = async () => {
  const parent = tmpdir();
  await mkdir(parent, {recursive: true});
  return mkdtemp(path.join(await realpath(parent), 'ft-next-bundle-'));
};
const digest = (content: string | Buffer) => createHash('sha256').update(content).digest('hex');
async function file(root: string, name: string, content: string) {
  await mkdir(path.dirname(path.join(root, name)), {recursive: true});
  await writeFile(path.join(root, name), content);
}
function forge(files: any[], payload = Buffer.alloc(0), extra = Buffer.alloc(0), omittedPrefix = '') {
  const base = productionFixtureFiles({version: '0.2.0', platform: 'linux-x64'});
  const records = Object.entries(base).filter(([name]) => !omittedPrefix || !name.startsWith(omittedPrefix))
    .map(([name, text]) => ({entry: entry(name, text), body: Buffer.from(text)}));
  let offset = 0;
  for (const value of files) {
    const size = Number.isSafeInteger(value.bytes) && value.bytes >= 0 ? value.bytes : 0;
    records.push({entry: value, body: payload.subarray(offset, offset + size)}); offset += size;
  }
  records.sort((a, b) => a.entry.path < b.entry.path ? -1 : a.entry.path > b.entry.path ? 1 : 0);
  const json = Buffer.from(JSON.stringify({schema: 1, version: '0.2.0', platform: 'linux-x64', files: records.map(r => r.entry)}));
  const length = Buffer.alloc(4); length.writeUInt32BE(json.length);
  return gzipSync(Buffer.concat([BUNDLE_MAGIC, length, json, ...records.map(r => r.body), extra]));
}
const entry = (name: string, content = 'x') => ({path: name, bytes: Buffer.byteLength(content), sha256: digest(content), executable: false});

test('bundle roundtrip includes licenses, omits secrets/wrappers/.bin and unnecessary runtime', async () => {
  const directory = await temporary();
  try {
    const source = path.join(directory, 'source'), stage = path.join(directory, 'stage');
    await writeProductionFixture(source, {version: '0.2.0', platform: 'linux-x64'});
    await file(source, 'src/a.ts', 'hello\n');
    await file(source, 'runtime/bin/node', 'fake node');
    await file(source, 'runtime/LICENSE', 'Node license');
    await file(source, 'runtime/bin/npm', 'not shipped');
    await file(source, 'node_modules/.bin/tsx', 'not shipped');
    await file(source, 'node_modules/tsx/index.js', 'loader');
    await file(source, 'THIRD-PARTY-LICENSES/a/LICENSE', 'license');
    await file(source, 'THIRD-PARTY-LICENSES.json', '{}');
    await file(source, 'NODE-LICENSE', 'license');
    await file(source, '.local/db.json', 'secret');
    await file(source, 'bootstrap.mjs', 'stable');
    const archive = path.join(directory, 'update.gz');
    const stats = await createUpdateBundle({sourceRoot: source, destination: archive, version: '0.2.0', platform: 'linux-x64'});
    assert.equal(stats.sha256, digest(await readFile(archive)));
    assert.equal(stats.bytes, (await lstat(archive)).size);
    const extracted = await extractUpdateBundle({archive, stageRoot: stage, expected: {version: '0.2.0', platform: 'linux-x64'}});
    assert.equal(extracted.entries, stats.entries);
    assert.equal(await readFile(path.join(stage, 'src/a.ts'), 'utf8'), 'hello\n');
    for (const name of ['.local', 'bootstrap.mjs', 'runtime/bin/npm', 'node_modules/.bin'])
      await assert.rejects(lstat(path.join(stage, name)), {code: 'ENOENT'});
    assert.equal(await readFile(path.join(stage, 'THIRD-PARTY-LICENSES/a/LICENSE'), 'utf8'), 'license');
    if (process.platform !== 'win32') assert.equal((await lstat(path.join(stage, 'runtime/bin/node'))).mode & 0o777, 0o755);
  } finally { await rm(directory, {recursive: true, force: true}); }
});
test('Windows bundle has only runtime/node.exe and LICENSE', async () => {
  const directory = await temporary();
  try {
    await writeProductionFixture(directory, {version: '1.2.3', platform: 'win32-x64'});
    await file(directory, 'runtime/node.exe', 'exe'); await file(directory, 'runtime/LICENSE', 'license');
    await file(directory, 'runtime/npm.cmd', 'no');
    const archive = path.join(directory, 'update.gz');
    const stats = await createUpdateBundle({sourceRoot: directory, destination: archive, version: '1.2.3', platform: 'win32-x64'});
    assert.ok(stats.entries >= requiredApplicationFiles('win32-x64').length);
    await extractUpdateBundle({archive, stageRoot: path.join(directory, 'stage'), expected: {version: '1.2.3', platform: 'win32-x64'}});
    await assert.rejects(lstat(path.join(directory, 'stage/runtime/npm.cmd')), {code: 'ENOENT'});
  } finally { await rm(directory, {recursive: true, force: true}); }
});
test('producer rejects missing indispensable content, UI, runtime, services and loader before output', async t => {
  for (const name of ['content', 'dist', 'content/public-exam-bank.ts', 'dist/assets/app.js',
    'runtime/LICENSE', 'scripts/update-helper.mjs', 'src/server/routes.ts', 'node_modules/tsx/dist/loader.mjs'])
    await t.test(name, async () => {
      const directory = await temporary();
      try {
        const source = path.join(directory, 'source'), archive = path.join(directory, 'out.gz');
        await writeProductionFixture(source, {version: '0.2.0', platform: 'linux-x64'});
        await rm(path.join(source, name), {recursive: true});
        await assert.rejects(createUpdateBundle({sourceRoot: source, destination: archive,
          version: '0.2.0', platform: 'linux-x64'}), /INCOMPLETE_UPDATE|ENOENT/);
        await assert.rejects(lstat(archive), {code: 'ENOENT'});
      } finally { await rm(directory, {recursive: true, force: true}); }
    });
});
test('handcrafted bundles cannot omit content, dist or an index-referenced UI asset', async t => {
  for (const prefix of ['content/', 'dist/', 'dist/assets/app.js']) await t.test(prefix, async () => {
    const directory = await temporary();
    try {
      const archive = path.join(directory, 'out.gz'), stageRoot = path.join(directory, 'stage');
      await writeFile(archive, forge([], Buffer.alloc(0), Buffer.alloc(0), prefix));
      await assert.rejects(extractUpdateBundle({archive, stageRoot, expected: {version: '0.2.0', platform: 'linux-x64'}}), /INCOMPLETE_UPDATE/);
      await assert.rejects(lstat(stageRoot), {code: 'ENOENT'});
    } finally { await rm(directory, {recursive: true, force: true}); }
  });
});
test('producer checks release identity, version/platform and real UI script entry', async t => {
  for (const mismatch of ['name', 'version', 'platform', 'index']) await t.test(mismatch, async () => {
    const directory = await temporary();
    try {
      await writeProductionFixture(directory, {version: '0.2.0', platform: 'linux-x64'});
      if (mismatch === 'index') await file(directory, 'dist/index.html', '<html>empty application</html>');
      else {
        const metadata = JSON.parse(await readFile(path.join(directory, 'release.json'), 'utf8'));
        metadata[mismatch] = mismatch === 'version' ? '9.9.9' : mismatch === 'platform' ? 'win32-x64' : 'other';
        await file(directory, 'release.json', JSON.stringify(metadata));
      }
      await assert.rejects(createUpdateBundle({sourceRoot: directory, destination: path.join(directory, 'out.gz'),
        version: '0.2.0', platform: 'linux-x64'}), /IDENTITY_MISMATCH|MISSING_UI_ENTRY/);
    } finally { await rm(directory, {recursive: true, force: true}); }
  });
});
test('unsafe paths are rejected on every platform', () => {
  for (const name of ['../escape', '/src/a', 'src/../../escape', 'src\\a', 'C:/a', 'src/a:ads',
    'src/CON', 'src/com1.txt', 'src/a.', 'src/a ', 'src//a', 'src/\u0000a', 'src/a?b',
    '.local/db.json', '.git/config', 'bootstrap.mjs', 'launch.cmd', 'node_modules/.bin/tsx'])
    assert.throws(() => validateBundlePath(name), /./, name);
});
test('commented-only script entry, including an unclosed comment, is rejected by producer and extractor', async t => {
  for (const closed of [true, false]) await t.test(`closed=${closed}`, async () => {
    const directory = await temporary();
    try {
      const source = path.join(directory, 'source'), archive = path.join(directory, 'valid.gz');
      await writeProductionFixture(source, {version: '0.2.0', platform: 'linux-x64'});
      await createUpdateBundle({sourceRoot: source, destination: archive, version: '0.2.0', platform: 'linux-x64'});
      const html = `<!doctype html><!-- <script src="/assets/app.js"></script>${closed ? ' -->' : ''}`;
      await file(source, 'dist/index.html', html);
      await assert.rejects(createUpdateBundle({sourceRoot: source, destination: path.join(directory, 'rejected.gz'),
        version: '0.2.0', platform: 'linux-x64'}), /MISSING_UI_ENTRY/);
      await rewriteUpdateBundle(archive, files => { files.set('dist/index.html', Buffer.from(html)); });
      const stageRoot = path.join(directory, 'stage');
      await assert.rejects(extractUpdateBundle({archive, stageRoot, expected: {version: '0.2.0', platform: 'linux-x64'}}), /MISSING_UI_ENTRY/);
      await assert.rejects(lstat(stageRoot), {code: 'ENOENT'});
    } finally { await rm(directory, {recursive: true, force: true}); }
  });
});
test('malformed archives fail closed and remove partial staging', async t => {
  const cases: Array<[string, Buffer]> = [
    ['traversal', forge([entry('src/../../escape')], Buffer.from('x'))],
    ['duplicate', forge([entry('src/a'), entry('src/a')], Buffer.from('xx'))],
    ['case directory collision', forge([entry('src/A/a'), entry('src/a/b')], Buffer.from('xx'))],
    ['case file collision', forge([entry('src/A'), entry('src/a')], Buffer.from('xx'))],
    ['file parent', forge([entry('src/a'), entry('src/a/b')], Buffer.from('xx'))],
    ['hash', forge([{...entry('src/a'), sha256: '0'.repeat(64)}], Buffer.from('x'))],
    ['truncated', forge([entry('src/a', 'long')], Buffer.from('x'))],
    ['trailing', forge([entry('src/a')], Buffer.from('x'), Buffer.from('extra'))],
    ['invalid size', forge([{...entry('src/a'), bytes: -1}])],
    ['file too large', forge([{...entry('src/a'), bytes: BUNDLE_LIMITS.file + 1}])],
    ['fraction size', forge([{...entry('src/a'), bytes: 1.5}])],
    ['gzip corruption', Buffer.from('not gzip')],
  ];
  const huge = Buffer.alloc(4); huge.writeUInt32BE(BUNDLE_LIMITS.header + 1);
  cases.push(['header too large', gzipSync(Buffer.concat([BUNDLE_MAGIC, huge]))]);
  for (const [name, bytes] of cases) await t.test(name, async () => {
    const directory = await temporary();
    try {
      const archive = path.join(directory, 'update.gz'), stageRoot = path.join(directory, 'stage');
      await writeFile(archive, bytes);
      await assert.rejects(extractUpdateBundle({archive, stageRoot, expected: {version: '0.2.0', platform: 'linux-x64'}}));
      await assert.rejects(lstat(stageRoot), {code: 'ENOENT'});
    } finally { await rm(directory, {recursive: true, force: true}); }
  });
});
test('target mismatch, existing stage and existing output are not overwritten', async () => {
  const directory = await temporary();
  try {
    const archive = path.join(directory, 'update.gz'), stageRoot = path.join(directory, 'stage');
    await writeFile(archive, forge([entry('src/a')], Buffer.from('x')));
    await assert.rejects(extractUpdateBundle({archive, stageRoot, expected: {version: '0.3.0', platform: 'linux-x64'}}), /TARGET_MISMATCH/);
    await mkdir(stageRoot); await file(stageRoot, 'precious', 'keep');
    await assert.rejects(extractUpdateBundle({archive, stageRoot, expected: {version: '0.2.0', platform: 'linux-x64'}}));
    assert.equal(await readFile(path.join(stageRoot, 'precious'), 'utf8'), 'keep');
    await file(directory, 'runtime/bin/node', 'node'); await file(directory, 'runtime/LICENSE', 'license');
    const before = await readFile(archive);
    await assert.rejects(createUpdateBundle({sourceRoot: directory, destination: archive, version: '0.2.0', platform: 'linux-x64'}));
    assert.deepEqual(await readFile(archive), before);
  } finally { await rm(directory, {recursive: true, force: true}); }
});
test('symlink source and symlink staging parent are refused', async t => {
  const directory = await temporary();
  try {
    await mkdir(path.join(directory, 'source/src'), {recursive: true});
    await file(directory, 'outside/secret', 'secret');
    try { await symlink(path.join(directory, 'outside/secret'), path.join(directory, 'source/src/link')); }
    catch (error: any) { if (error.code === 'EPERM') return t.skip('Windows symlink privilege unavailable'); throw error; }
    await assert.rejects(createUpdateBundle({sourceRoot: path.join(directory, 'source'), destination: path.join(directory, 'out.gz'), version: '0.2.0', platform: 'linux-x64'}), /LINK/);
    await symlink(path.join(directory, 'outside'), path.join(directory, 'alias'), 'junction');
    await writeFile(path.join(directory, 'archive.gz'), forge([entry('src/a')], Buffer.from('x')));
    await assert.rejects(extractUpdateBundle({archive: path.join(directory, 'archive.gz'), stageRoot: path.join(directory, 'alias/stage'), expected: {version: '0.2.0', platform: 'linux-x64'}}), /UNSAFE_DIRECTORY/);
  } finally { await rm(directory, {recursive: true, force: true}); }
});
