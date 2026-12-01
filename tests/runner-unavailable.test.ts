import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, statSync} from 'node:fs';
import {chmod, copyFile, mkdir, mkdtemp, readFile, realpath, rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {runCode, runnerDeps, runnerBusy, containerLifetime, RunnerUnavailableError, __resetRunnerForTests} from '../src/server/runner.js';
import {exerciseById} from '../content/exercises.js';
import type {Exercise, TestCase} from '../src/core/types.js';

// Exercice synthétique minimal (aucune donnée utilisateur réelle).
const program = (over: Partial<Exercise>): Exercise => ({...exerciseById('ft_putchar'), id: 'test_program', kind: 'program', prototype: '', harness: '', allowedFunctions: ['read', 'write', 'printf', 'sqrt', 'puts', 'fprintf', 'stderr'], testCases: [], ...over});
const tc = (over: Partial<TestCase>): TestCase => ({name: 't', args: [], expected: '', hidden: false, ...over});

type PodmanResult = {code: number; out: string; err: string};
type Capture = {run: string[][]; exec: string[][]; input: {dirMode: number; files: Record<string, number>}};

// Podman factice : simule un conteneur sain et capture chaque appel.
function fakePodman(options: {imageCode?: number; buildCode?: number; runCode?: number; imageDelayMs?: number; capture?: Capture} = {}) {
  return async (args: string[]): Promise<PodmanResult> => {
    if (args[0] === 'image') {
      if (options.imageDelayMs) await delay(options.imageDelayMs);
      return {code: options.imageCode ?? 0, out: '', err: ''};
    }
    if (args[0] === 'build') return {code: options.buildCode ?? 0, out: '', err: ''};
    if (args[0] === 'run') {
      if (options.capture) {
        options.capture.run.push(args);
        const volume = args.find(a => a.includes(':/input:'))!;
        const dir = volume.slice(0, volume.indexOf(':/input:'));
        options.capture.input.dirMode = statSync(dir).mode & 0o777;
        for (const file of ['user.c', 'prototype.h', 'harness.c'])
          options.capture.input.files[file] = statSync(path.join(dir, file)).mode & 0o777;
      }
      return {code: options.runCode ?? 0, out: 'container\n', err: ''};
    }
    if (args[0] === 'exec') {
      if (options.capture) options.capture.exec.push(args);
      if (args[2] === 'nm') return args[3] === '-u'
        ? {code: 0, out: '         U write\n', err: ''} : {code: 0, out: '0000000000000000 T main\n', err: ''};
      return {code: 0, out: '', err: ''};
    }
    return {code: 0, out: '', err: ''};
  };
}

// Installation jetable par test : jamais le vrai .local du dépôt. Le vrai
// Containerfile est copié en lecture seule pour que l'initialisation paresseuse
// s'exécute sur des chemins réalistes sans toucher à l'installation.
type RunnerFixture = {root: string; imageRef: string; localDir: string};
// Dépendances injectées le temps d'un test, puis rétablies : jamais de Podman
// réel, jamais d'écriture dans le vrai .local. Chaque test repart d'un état
// d'initialisation vierge.
async function withRunnerFakes(deps: {probe: () => {connection?: string}; podman: (args: string[], timeout?: number, stdin?: string) => Promise<PodmanResult>}, fn: (fixture: RunnerFixture) => Promise<void>) {
  const real = {root: runnerDeps.root, probe: runnerDeps.probe, podman: runnerDeps.podman};
  // macOS expose sa tmpdir sous le lien /var -> /private/var : résoudre la
  // racine réelle avant de créer l'installation de test.
  const base = await realpath(os.tmpdir());
  const root = await mkdtemp(path.join(base, 'ft-next-runner-'));
  await mkdir(path.join(root, 'scripts'), {recursive: true});
  await copyFile(new URL('../scripts/Containerfile.runner', import.meta.url), path.join(root, 'scripts', 'Containerfile.runner'));
  await chmod(path.join(root, 'scripts', 'Containerfile.runner'), 0o444);
  __resetRunnerForTests();
  runnerDeps.root = root;
  runnerDeps.probe = deps.probe;
  runnerDeps.podman = deps.podman;
  try { await fn({root, imageRef: path.join(root, '.local', 'runner-image'), localDir: path.join(root, '.local')}); }
  finally {
    runnerDeps.root = real.root;
    runnerDeps.probe = real.probe;
    runnerDeps.podman = real.podman;
    __resetRunnerForTests();
    await rm(root, {recursive: true, force: true});
  }
}

test('Podman absent au premier besoin : RunnerUnavailableError 503, aucun repli hôte, nouvelle tentative propre', async () => {
  let probes = 0;
  const calls: string[][] = [];
  await withRunnerFakes({
    probe: () => { probes++; throw new Error('PODMAN_LOCAL_ENGINE_REQUIRED'); },
    podman: async args => { calls.push(args); return {code: 0, out: '', err: ''}; },
  }, async () => {
    await assert.rejects(runCode(program({testCases: [tc({})]}), 'int main(void){return 0;}'), (error: unknown) => {
      assert.ok(error instanceof RunnerUnavailableError);
      assert.equal(error.status, 503);
      assert.equal(error.code, 'RUNNER_UNAVAILABLE');
      assert.match(error.message, /Runner indisponible : Podman local absent/);
      return true;
    });
    assert.equal(probes, 1);
    assert.deepEqual(calls, [], 'aucune commande Podman pendant l’indisponibilité');
    assert.equal(runnerBusy(), false);
  });
  // L'échec libère l'initialisation : la compilation suivante réessaie proprement.
  await withRunnerFakes({probe: () => ({}), podman: fakePodman()}, async () => {
    const retried = await runCode(program({id: 'retry', testCases: [tc({})]}), 'int main(void){return 0;}');
    assert.equal(retried.correct, true);
  });
});

test('une commande Podman qui rejette (binaire disparu) reste une indisponibilité 503', async () => {
  await withRunnerFakes({probe: () => ({}), podman: async () => { throw new Error('spawn podman ENOENT'); }}, async () => {
    await assert.rejects(runCode(program({testCases: [tc({})]}), 'int main(void){return 0;}'), (error: unknown) => {
      assert.ok(error instanceof RunnerUnavailableError);
      assert.equal(error.status, 503);
      assert.equal(error.code, 'RUNNER_UNAVAILABLE');
      return true;
    });
    assert.equal(runnerBusy(), false);
  });
});

test('initialisation paresseuse : une seule sonde, même pour des compilations concurrentes', async () => {
  let probes = 0;
  const capture: Capture = {run: [], exec: [], input: {dirMode: 0, files: {}}};
  await withRunnerFakes({probe: () => { probes++; return {}; }, podman: fakePodman({imageDelayMs: 80, capture})}, async () => {
    assert.equal(probes, 0, 'aucune sonde avant la première compilation');
    const first = runCode(program({testCases: [tc({})]}), 'int main(void){return 0;}');
    const second = runCode(program({id: 'p2', testCases: [tc({})]}), 'int main(void){return 0;}');
    assert.equal(runnerBusy(), true, 'runnerBusy doit rester vrai pendant l’initialisation unique');
    assert.equal((await Promise.all([first, second])).every(r => r.correct), true);
    assert.equal(probes, 1, 'deux compilations concurrentes partagent la même initialisation');
    assert.equal(capture.run.length, 2, 'chaque compilation a pourtant son conteneur');
    // Cache en mémoire : une nouvelle compilation ne re-sonde pas.
    const third = await runCode(program({id: 'p3', testCases: [tc({})]}), 'int main(void){return 0;}');
    assert.equal(third.correct, true);
    assert.equal(probes, 1);
    assert.equal(runnerBusy(), false);
  });
});

test('contrat du conteneur sous umask 077 : entrée lisible (0644/0755), aucun seccomp maison, durée bornée, --kill-after=3', async () => {
  const capture: Capture = {run: [], exec: [], input: {dirMode: 0, files: {}}};
  await withRunnerFakes({probe: () => ({}), podman: fakePodman({capture})}, async fixture => {
    const previous = process.umask(0o077);
    try {
      const cases = 3;
      const r = await runCode(program({id: 'modes', testCases: [tc({name: 'a'}), tc({name: 'b'}), tc({name: 'c'})]}), 'int main(void){return 0;}');
      assert.equal(r.correct, true);
      assert.equal(capture.input.dirMode, 0o755, 'le dossier d’entrée reste traversable par le conteneur');
      assert.deepEqual(Object.values(capture.input.files), [0o644, 0o644, 0o644], 'user.c/prototype.h/harness.c explicites malgré l’umask');
      const run = capture.run.at(-1)!;
      assert.ok(!run.some(a => /seccomp/i.test(a)), 'aucun profil seccomp maison ne doit être passé');
      const volume = run.find(a => a.includes(':/input:'))!;
      // La référence d'image de l'installation jetable, enregistrée par l'initialisation.
      const image = (await readFile(fixture.imageRef, 'utf8')).trim();
      assert.equal(image, 'localhost/ft-next-runner:1');
      assert.deepEqual(run, ['run', '-d', '--rm', '--name', run[4], '--network=none', '--read-only', '--cap-drop=ALL',
        '--security-opt', 'no-new-privileges', '--pids-limit=32', '--cpus=.75', '--memory=192m', '--memory-swap=192m',
        '--ulimit', 'nofile=64:64', '--ulimit', 'fsize=4194304:4194304', '--user=1000:1000',
        '--tmpfs', '/work:rw,exec,size=32m,mode=1777', '--tmpfs', '/tmp:rw,noexec,size=8m,mode=1777',
        '-v', volume, image, 'sleep', String(containerLifetime(cases))]);
      const compile = capture.exec.find(a => a.includes('cc') && a.includes('/work/user.o'))!;
      assert.deepEqual(compile.slice(2, 5), ['timeout', '--kill-after=3', '12']);
      const link = capture.exec.find(a => a.includes('cc') && a.includes('/work/program'))!;
      assert.deepEqual(link.slice(2, 5), ['timeout', '--kill-after=3', '12']);
      assert.ok(capture.exec.some(a => a.includes('--signal=KILL')), 'le SIGKILL par cas reste');
    } finally { process.umask(previous); }
  });
});

test('un échec de construction de l’image reste une indisponibilité, sans écriture de référence', async () => {
  await withRunnerFakes({probe: () => ({}), podman: fakePodman({imageCode: 1, buildCode: 1})}, async fixture => {
    await assert.rejects(runCode(program({testCases: [tc({})]}), 'int main(void){return 0;}'), (error: unknown) => {
      assert.ok(error instanceof RunnerUnavailableError);
      assert.equal(error.status, 503);
      assert.match(error.message, /construction de l’image/);
      return true;
    });
    // Aucune référence n'est enregistrée après un échec : rien n'a été créé
    // dans l'installation jetable (donc rien dans le vrai .local non plus).
    assert.equal(existsSync(fixture.imageRef), false, 'la référence d’image ne doit pas être écrite après un échec');
    assert.equal(runnerBusy(), false);
  });
});

test('POST /api/attempts/:id/run répond 503 sans run, preuve ni mastery quand Podman est absent', {timeout: 90_000}, async () => {
  const {startTestServer} = await import('./test-server.js');
  // Un PATH sans podman : la sonde paresseuse échoue à la première compilation.
  const emptyBin = await mkdtemp(path.join(os.tmpdir(), 'ft-next-nopodman-'));
  const server = await startTestServer({env: {PATH: emptyBin}});
  try {
    const base = server.base;
    const login = await fetch(`${base}/api/auth/login`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({username: 'sans-podman'})});
    assert.equal(login.status, 200);
    const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0];
    const api = async (route: string, method: string, body?: unknown) => fetch(base + route, {
      method, headers: {'Content-Type': 'application/json', Cookie: cookie}, body: body === undefined ? undefined : JSON.stringify(body),
    });
    const created = await (await api('/api/attempts', 'POST', {exerciseId: 'ft_putchar', mode: 'free'})).json();
    const attemptId = created.attempt.id;
    const before = await (await api('/api/state', 'GET')).json();
    const response = await api(`/api/attempts/${attemptId}/run`, 'POST', {code: 'void ft_putchar(char c){(void)c;}'});
    assert.equal(response.status, 503);
    assert.match(JSON.stringify(await response.json()), /indisponible|RUNNER_UNAVAILABLE/i);
    const after = await (await api('/api/state', 'GET')).json();
    const attempt = after.attempts.find((a: {id: string}) => a.id === attemptId);
    assert.equal(attempt.runs.length, 0, 'aucun run ne doit être enregistré');
    assert.notEqual(attempt.running, true, 'la tentative ne doit pas rester marquée en cours');
    assert.equal(after.evidence.length, before.evidence.length, 'aucune preuve ne doit être ajoutée');
    assert.equal(after.events.length, before.events.length, 'aucun événement code_run ne doit être ajouté');
    assert.deepEqual(after.mastery, before.mastery, 'aucune mastery ne doit bouger');
  } finally {
    await server.close();
    await rm(emptyBin, {recursive: true, force: true});
  }
});
