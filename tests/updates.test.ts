import assert from 'node:assert/strict';
import {test} from 'node:test';
import {EventEmitter} from 'node:events';
import express from 'express';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {createReleaseFetcher, createUpdateChecker, currentVersion, parseRelease, updateRouter, type UpdateRequest, type UpdateResponse} from '../src/server/updates.js';

const release = {tag_name: 'v0.2.0', html_url: 'https://github.com/Eldayia/ft_next/releases/tag/v0.2.0'};
test('versions: latest, equal, older et valeurs invalides/prerelease', async () => {
  for (const [v, expected] of [['0.1.0', true], ['0.2.0', false], ['0.3.0', false], ['bad', false], ['0.1.0-beta', false]] as const) {
    const check = createUpdateChecker({request: async () => ({tag: '0.2.0', url: release.html_url}), now: () => 10});
    assert.equal((await check(v)).available, expected, v);
  }
});
test('parsing strict: refuse draft, prerelease, URL et tag invalides; conserve tag v brut dans le lien', () => {
  assert.deepEqual(parseRelease(release), {tag: '0.2.0', url: release.html_url});
  assert.equal(parseRelease({...release, draft: true}), null);
  assert.equal(parseRelease({...release, prerelease: true}), null);
  assert.equal(parseRelease({...release, tag_name: 'v0.2.0-beta'}), null);
  assert.equal(parseRelease({...release, html_url: 'https://evil.example/a'}), null);
});
test('cache TTL, déduplication concurrente et erreurs temporairement mises en cache', async () => {
  let time = 100, calls = 0;
  const check = createUpdateChecker({now: () => time, request: async () => { calls++; await Promise.resolve(); return null; }});
  const [a, b] = await Promise.all([check(), check()]);
  assert.equal(calls, 1);
  assert.equal(a.cachedUntil, 100 + 24 * 60 * 60 * 1000);
  assert.equal(b.available, false);
  await check(); assert.equal(calls, 1);
  time += 24 * 60 * 60 * 1000 + 1;
  await check(); assert.equal(calls, 2);
});
test('optout interdit tout accès réseau et version lue depuis package.json, indépendamment de npm_package_version', async () => {
  let calls = 0;
  const check = createUpdateChecker({enabled: () => false, request: async () => { calls++; return null; }});
  assert.equal((await check()).available, false);
  assert.equal(calls, 0);
  const previous = process.env.npm_package_version;
  process.env.npm_package_version = '99.88.77';
  try {
    const pkg = JSON.parse(readFileSync(path.resolve('package.json'), 'utf8')) as {version:string};
    assert.equal(currentVersion(), pkg.version);
    assert.notEqual(currentVersion(), process.env.npm_package_version);
  } finally {
    if (previous === undefined) delete process.env.npm_package_version;
    else process.env.npm_package_version = previous;
  }
});
test('transport: 403 et 404 sont refusés et les corps sont drainés', async () => {
  for (const status of [403, 404]) {
    let resumed = false;
    const response = new EventEmitter() as UpdateResponse;
    response.statusCode = status;
    response.resume = () => { resumed = true; };
    const fetchRelease = createReleaseFetcher((_url, _headers, callback) => {
      queueMicrotask(() => callback(response));
      const req = new EventEmitter() as UpdateRequest;
      req.destroy = () => {};
      return req;
    });
    assert.equal(await fetchRelease(100), null);
    assert.equal(resumed, true);
  }
});
test('transport: JSON invalide et réponse au-delà de la limite sont refusés', async () => {
  for (const body of ['{invalid', JSON.stringify({tag_name:'v0.2.0',html_url:release.html_url}).padEnd(65 * 1024, ' ')]) {
    let destroyed = false;
    const response = new EventEmitter() as UpdateResponse;
    response.statusCode = 200;
    response.resume = () => {};
    const fetchRelease = createReleaseFetcher((_url, _headers, callback) => {
      queueMicrotask(() => {
        callback(response);
        response.emit('data', Buffer.from(body));
        response.emit('end');
      });
      const req = new EventEmitter() as UpdateRequest;
      req.destroy = () => { destroyed = true; };
      return req;
    });
    assert.equal(await fetchRelease(100), null);
    if (body.length > 64 * 1024) assert.equal(destroyed, true);
  }
});
test('timeout détruit effectivement la requête HTTPS contrôlée', async () => {
  let destroyed = false;
  const fetchRelease = createReleaseFetcher(() => {
    const req = new EventEmitter() as UpdateRequest;
    req.destroy = () => { destroyed = true; req.emit('error', new Error('aborted')); };
    return req;
  });
  assert.equal(await fetchRelease(10), null);
  assert.equal(destroyed, true);
});
test('route réellement montée à /api/updates répond JSON sans double préfixe; optout sans réseau', async t => {
  const previous = process.env.FT_NEXT_UPDATE_CHECK;
  process.env.FT_NEXT_UPDATE_CHECK = '0';
  const app = express();
  app.use('/api/updates', updateRouter);
  app.use((_req, res) => res.sendStatus(404));
  const server = app.listen(0, '127.0.0.1');
  server.unref();
  await new Promise<void>(resolve => server.once('listening', resolve));
  t.after(async () => {
    if (server.listening) {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
    assert.equal(server.listening, false);
    if (previous === undefined) delete process.env.FT_NEXT_UPDATE_CHECK;
    else process.env.FT_NEXT_UPDATE_CHECK = previous;
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
    const response = await fetch(`http://127.0.0.1:${address.port}/api/updates`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') ?? '', /application\/json/);
    const body = await response.json() as {currentVersion:string; available:boolean};
    assert.equal(body.currentVersion, currentVersion());
    assert.equal(body.available, false);
});
