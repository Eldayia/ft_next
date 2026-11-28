import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {appendFile, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';

const exec = promisify(execFile);
const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const COMMIT = /^[a-f0-9]{40}$/;
const REF = /^refs\/(heads|tags)\/[A-Za-z0-9._\/-]+$/;
const BUMPS = ['patch', 'minor', 'major'];
const BOT = ['-c', 'user.name=github-actions[bot]', '-c', 'user.email=41898282+github-actions[bot]@users.noreply.github.com'];
const repo = fileURLToPath(new URL('..', import.meta.url));

function check(condition, message) {
  if (!condition) throw new Error(message);
}
function parseVersion(version, label) {
  check(typeof version === 'string' && VERSION.test(version), `${label} must be a stable X.Y.Z version`);
  const parts = version.split('.').map(Number);
  check(parts.every(Number.isSafeInteger), `${label} is out of range`);
  return parts;
}
function compare(a, b) {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  return 0;
}

// An explicit version wins over the bump level; either way the result is
// strictly greater than the current version.
export function nextVersion({current, bump, version}) {
  const base = parseVersion(current, 'Current version');
  let next;
  if (version !== undefined && version !== '') next = version;
  else {
    check(BUMPS.includes(bump), 'bump must be patch, minor or major');
    const [major, minor, patch] = base;
    next = bump === 'major' ? `${major + 1}.0.0` : bump === 'minor' ? `${major}.${minor + 1}.0` : `${major}.${minor}.${patch + 1}`;
  }
  check(compare(parseVersion(next, 'New version'), base) > 0, 'New version must be greater than the current version');
  return next;
}

// Decides what the release workflow does for this trigger, before any write.
// mode: 'tag' (existing tag, historical path), 'validate' (no publication) or
// 'bump' (new version committed and tagged from main).
export function planRelease({eventName, ref, sha, current, bump, version, publish}) {
  check(typeof sha === 'string' && COMMIT.test(sha), 'Invalid triggering commit');
  check(typeof ref === 'string' && REF.test(ref), 'Invalid triggering ref');
  if (eventName === 'push') {
    check(ref.startsWith('refs/tags/'), 'A push release must come from a tag');
    return {mode: 'tag', publish: true, version: '', ref, sha};
  }
  check(eventName === 'workflow_dispatch', 'Unsupported release trigger');
  check(publish === 'true' || publish === 'false', 'publish must be true or false');
  const explicit = version !== undefined && version !== '';
  if (ref.startsWith('refs/tags/')) {
    check(!explicit, 'An explicit version cannot be combined with an existing tag');
    return {mode: 'tag', publish: publish === 'true', version: '', ref, sha};
  }
  if (publish === 'false') {
    check(!explicit, 'An explicit version requires publish=true');
    return {mode: 'validate', publish: false, version: '', ref, sha};
  }
  check(ref === 'refs/heads/main', 'A new release can only be published from main');
  const next = nextVersion({current, bump, version});
  return {mode: 'bump', publish: true, version: next, ref: `refs/tags/v${next}`, sha: ''};
}

// Edits only the version fields so the committed formatting never changes.
export function withVersion(raw, version, occurrences) {
  let count = 0;
  const text = raw.replace(/("version"\s*:\s*)"[^"]*"/g, (match, prefix) => (++count <= occurrences ? `${prefix}"${version}"` : match));
  check(count >= occurrences, 'Version field not found');
  return text;
}

async function git(...args) {
  return (await exec('git', args, {cwd: repo})).stdout.trim();
}
async function output(values) {
  const lines = Object.entries(values).map(([key, value]) => `${key}=${value}\n`).join('');
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, lines);
  console.log(lines.trimEnd());
}

async function plan() {
  const {version: current} = JSON.parse(await readFile(path.join(repo, 'package.json'), 'utf8'));
  const result = planRelease({
    eventName: process.env.GITHUB_EVENT_NAME, ref: process.env.GITHUB_REF, sha: process.env.GITHUB_SHA, current,
    bump: process.env.RELEASE_BUMP, version: process.env.RELEASE_VERSION, publish: process.env.RELEASE_PUBLISH,
  });
  await output(result);
}

async function bump() {
  const version = process.env.RELEASE_NEW_VERSION;
  const sha = process.env.GITHUB_SHA;
  parseVersion(version, 'New version');
  check(COMMIT.test(sha ?? '') && process.env.GITHUB_REF === 'refs/heads/main' &&
    process.env.GITHUB_EVENT_NAME === 'workflow_dispatch', 'Releases are only prepared from a main dispatch');
  const tag = `refs/tags/v${version}`;
  check(await git('rev-parse', 'HEAD') === sha, 'Checkout is not the dispatched commit');
  check(await git('status', '--porcelain') === '', 'Working tree must be clean');
  const files = {pkg: path.join(repo, 'package.json'), lock: path.join(repo, 'package-lock.json')};
  const rawPkg = await readFile(files.pkg, 'utf8');
  const rawLock = await readFile(files.lock, 'utf8');
  const pkg = JSON.parse(rawPkg);
  const lock = JSON.parse(rawLock);
  nextVersion({current: pkg.version, version});
  check(lock.version === pkg.version && lock.packages?.[''].version === pkg.version, 'package-lock.json does not match package.json');
  // Fail before writing anything: main is still the dispatched commit and the tag is free.
  check((await git('ls-remote', '--exit-code', 'origin', 'refs/heads/main')).split(/\s+/)[0] === sha, 'main moved since the dispatch');
  check(await git('ls-remote', '--tags', 'origin', tag, `${tag}^{}`) === '' &&
    await git('tag', '--list', `v${version}`) === '', `Tag v${version} already exists`);
  const nextPkg = withVersion(rawPkg, version, 1);
  const nextLock = withVersion(rawLock, version, 2);
  assert.deepEqual(JSON.parse(nextPkg), {...pkg, version}, 'Unexpected package.json change');
  assert.deepEqual(JSON.parse(nextLock), {...lock, version, packages: {...lock.packages, '': {...lock.packages[''], version}}},
    'Unexpected package-lock.json change');
  await writeFile(files.pkg, nextPkg);
  await writeFile(files.lock, nextLock);
  await git('add', 'package.json', 'package-lock.json');
  check(await git('diff', '--cached', '--name-only') === 'package-lock.json\npackage.json', 'Unexpected staged files');
  await git(...BOT, 'commit', '--no-verify', '-m', `chore(release): v${version}`);
  await git(...BOT, 'tag', '-a', `v${version}`, '-m', `Ft_Next v${version}`, 'HEAD');
  const commit = await git('rev-parse', 'HEAD');
  // Not forced and atomic: refused if main advanced or the tag appeared meanwhile.
  await git('push', '--atomic', 'origin', `${commit}:refs/heads/main`, tag);
  check((await git('ls-remote', 'origin', `${tag}^{}`)).split(/\s+/)[0] === commit, 'Remote tag does not resolve to the release commit');
  await output({sha: commit, ref: tag, version});
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  check(!rest.length, 'Unexpected arguments');
  if (command === 'plan') await plan();
  else if (command === 'bump') await bump();
  else throw new Error('Expected plan or bump');
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  await main().catch(error => { console.error(error); process.exitCode = 1; });
