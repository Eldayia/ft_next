import {spawn, spawnSync} from 'node:child_process';
import {createServer} from 'node:net';
import {randomBytes} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {acquireInstallationProcessLock, abandonUpdateJob, assertJobId, prepareUpdateHandoff, cancelUpdateHandoff, readUpdateJob} from './update-core.mjs';
import {resolvePodmanTarget} from './podman-target.mjs';

export function resolveSupervisorPort(env) {
  const port = Number(env.FT_NEXT_PORT || env.NEXT_PORT || 4318);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('INVALID_PORT');
  return port;
}
export async function acquireSupervisorLock(installRoot) {
  const release = await acquireInstallationProcessLock(installRoot, 'supervisor');
  let releasePromise;
  return () => releasePromise ??= release();
}
export async function stopSupervisedChild(child, graceMs = 5000) {
  if (!child || child.exitCode !== null || child.signalCode !== null || child.pid === undefined) return;
  if (child.connected) {
    try { child.send({type: 'shutdown', reason: 'exit'}); } catch {}
  }
  if (process.platform !== 'win32') child.kill('SIGTERM');
  const deadline = Date.now() + graceMs;
  while (child.exitCode === null && child.signalCode === null && Date.now() < deadline) await delay(50);
  if (child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === 'win32') {
    await new Promise((resolve, reject) => {
      const killer = spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], {stdio: 'ignore', windowsHide: true});
      killer.once('error', reject); killer.once('exit', code => code === 0 ? resolve() : reject(new Error('CHILD_STOP_FAILED')));
    });
  } else child.kill('SIGKILL');
  for (let i = 0; i < 100 && child.exitCode === null && child.signalCode === null; i++) await delay(25);
  if (child.exitCode === null && child.signalCode === null) throw new Error('CHILD_STOP_FAILED');
}
export function openSupervisorBrowser(url) {
  // Never pass a URL through cmd.exe's command-string parser.
  const command = process.platform === 'win32' ? 'rundll32.exe' : 'xdg-open';
  const args = process.platform === 'win32' ? ['url.dll,FileProtocolHandler', url] : [url];
  const child = spawn(command, args, {stdio: 'ignore', detached: true, windowsHide: true});
  child.on('error', error => console.warn(`Ouvre ${url} (${error.message}).`)); child.unref();
}
async function assertPortAvailable(port) {
  await new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', () => reject(new Error('PORT_ALREADY_USED')));
    server.listen(port, '127.0.0.1', () => server.close(error => error ? reject(error) : resolve()));
  });
}
export function createUpdateCoordinator({
  installRoot, server, releaseLock, drainTimeoutMs = 30_000,
  prepare = prepareUpdateHandoff, cancel = cancelUpdateHandoff,
  launchHelper = (handoff, jobId) => spawn(handoff.node, [handoff.helper, installRoot, jobId], {
    cwd: installRoot, detached: true, windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  }),
  onHandoff = () => {}, onRestartOld = () => {}, onError = error => console.error(error.message),
}) {
  let active = null, timer, handedOff = false, handoffStarted = false, aborting = false;
  let preparedJob = null, restartRequested = false, abortTask = null;
  const send = message => { if (server.connected) server.send(message); };
  function abort(errorCode) {
    if (abortTask) return abortTask;
    if (!active || handedOff || handoffStarted) return Promise.resolve();
    aborting = true; clearTimeout(timer);
    const id = active;
    abortTask = (async () => {
      await cancel(installRoot, id, errorCode);
      active = null;
      send({type: 'update-abort', jobId: id, errorCode});
    })().finally(() => { aborting = false; abortTask = null; });
    return abortTask;
  }
  async function handleMessage(message) {
    if (!message || typeof message !== 'object') return;
    if (message.type === 'update-apply') {
      assertJobId(message.jobId);
      if (active || handedOff) {
        if (active === message.jobId) return;
        send({type: 'update-abort', jobId: message.jobId, errorCode: 'UPDATE_BUSY'}); return;
      }
      // Reserve synchronously before awaiting disk I/O.
      active = message.jobId;
      try {
        const handoff = await prepare(installRoot, active);
        active = message.jobId;
        timer = setTimeout(() => { abort('UPDATE_DRAIN_TIMEOUT').catch(onError); }, drainTimeoutMs);
        coordinator.handoff = handoff;
        preparedJob = active;
        send({type: 'update-drain', jobId: active});
      } catch (error) {
        const id = active; active = null;
        // Before recovery.json is created, an unsuccessful handoff can be abandoned.
        // If disk failed after the marker, preserve it for fail-closed recovery.
        try { await abandonUpdateJob(installRoot, id, 'UPDATE_HANDOFF_FAILED'); } catch {}
        send({type: 'update-abort', jobId: id, errorCode: 'UPDATE_HANDOFF_FAILED'}); throw error;
      }
    } else if (message.type === 'update-restart-old' && message.jobId === preparedJob &&
        preparedJob && !handoffStarted && !handedOff && !restartRequested) {
      // The trusted child certifies that requests/runners are drained and its
      // listener has closed, but pool.close or another final shutdown step failed.
      // This is NOT a quiescent acknowledgement and never starts the helper.
      restartRequested = true;
      const errorCode = ['UPDATE_CLOSE_FAILED', 'UPDATE_CLOSE_TIMEOUT'].includes(message.errorCode)
        ? message.errorCode : 'UPDATE_OLD_RESTART_REQUIRED';
      await abort(errorCode);
      await stopSupervisedChild(server);
      await onRestartOld(preparedJob);
    } else if (message.type === 'quiescent' && active && message.jobId === active &&
        coordinator.handoff && !handoffStarted && !aborting) {
      handoffStarted = true;
      clearTimeout(timer);
      const helper = launchHelper(coordinator.handoff, active);
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => { cleanup(); reject(new Error('HELPER_START_TIMEOUT')); }, 10_000);
        const cleanup = () => { clearTimeout(timeout); helper.off('message', ready); helper.off('error', failed); helper.off('exit', failed); };
        const ready = value => { if (value?.type === 'helper-ready') { cleanup(); resolve(); } };
        const failed = error => { cleanup(); reject(error instanceof Error ? error : new Error('HELPER_START_FAILED')); };
        helper.on('message', ready); helper.once('error', failed); helper.once('exit', failed);
      }).catch(async error => {
        if (helper.connected) helper.send({type: 'helper-abort'});
        handoffStarted = false;
        await abort('UPDATE_HELPER_FAILED'); throw error;
      });
      send({type: 'shutdown', reason: 'update'});
      // Helper starts switching only on IPC disconnect AND the supervisor has stopped its server.
      await stopSupervisedChild(server);
      await releaseLock();
      helper.send({type: 'helper-apply', supervisorPid: process.pid});
      helper.disconnect(); helper.unref();
      handedOff = true;
      onHandoff();
    }
  }
  const coordinator = {handleMessage, abort, get applying() { return active !== null; },
    get handedOff() { return handedOff; }, dispose() { clearTimeout(timer); }, handoff: undefined};
  return coordinator;
}
export function buildSupervisorArguments(installRoot, entry, platform = process.platform) {
  if (!['services', 'server'].includes(entry)) throw new Error('INVALID_SUPERVISOR_ENTRY');
  const paths = platform === 'win32' ? path.win32 : path.posix;
  const tsx = paths.join(installRoot, 'node_modules', 'tsx', 'dist', 'loader.mjs');
  const script = entry === 'services' ? paths.join(installRoot, 'scripts', 'services.ts')
    : paths.join(installRoot, 'src', 'server', 'index.ts');
  // Node interprets --import as a module specifier, not a native filesystem
  // argument. In particular C:\... is an unsupported "c:" URL scheme.
  return ['--import', pathToFileURL(tsx, {windows: platform === 'win32'}).href, script];
}
function defaultPrepareServices({node, args, installRoot, env}) {
  const result = spawnSync(node, args, {
    cwd: installRoot, env, encoding: 'utf8', stdio: 'inherit', timeout: 180_000, windowsHide: true,
  });
  if (result.error || result.status !== 0) throw new Error('SERVICES_START_FAILED');
}
function defaultSpawnServer({node, args, installRoot, env}) {
  return spawn(node, args, {
    cwd: installRoot, env, stdio: ['ignore', 'inherit', 'inherit', 'ipc'], windowsHide: true,
  });
}
export async function runSupervisor({
  installRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
  env = process.env, openBrowser = openSupervisorBrowser,
  // Module-level injection for tests/integrators, never selected by an HTTP
  // request or environment-provided command/path.
  probePodman = resolvePodmanTarget, prepareServices = defaultPrepareServices, spawnServer = defaultSpawnServer,
  resumeServices = false,
} = {}) {
  installRoot = path.resolve(installRoot);
  const port = resolveSupervisorPort(env);
  const releaseLock = await acquireSupervisorLock(installRoot);
  let server, coordinator, transferred = false, stopping = false, restartOld = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    await stopSupervisedChild(server);
  };
  const onSignal = () => { stop().catch(error => console.error(error.message)); };
  const onParentMessage = message => {
    if (message?.type === 'supervisor-stop') onSignal();
    if (message?.type === 'update-commit' && message.jobId === env.FT_NEXT_UPDATE_JOB_ID && server?.connected)
      server.send({type: 'update-commit', jobId: message.jobId});
  };
  process.on('SIGINT', onSignal); process.on('SIGTERM', onSignal); process.on('message', onParentMessage);
  try {
    await assertPortAvailable(port);
    const target = await probePodman({env});
    const instanceId = /^[a-f0-9]{48}$/.test(env.FT_NEXT_EXPECTED_INSTANCE ?? '')
      ? env.FT_NEXT_EXPECTED_INSTANCE : randomBytes(24).toString('hex');
    const childEnv = {...env, FT_NEXT_PORT: String(port), FT_NEXT_INSTANCE_ID: instanceId, FT_NEXT_MANAGED_LAUNCH: '1'};
    delete childEnv.FT_NEXT_PODMAN_CONNECTION;
    if (target.connection) childEnv.FT_NEXT_PODMAN_CONNECTION = target.connection;
    const tsx = path.join(installRoot, 'node_modules', 'tsx', 'dist', 'loader.mjs');
    if (env.FT_NEXT_UPDATE_JOB_ID) {
      assertJobId(env.FT_NEXT_UPDATE_JOB_ID);
      const job = await readUpdateJob(installRoot, env.FT_NEXT_UPDATE_JOB_ID);
      if (job.phase !== 'checking') throw new Error('INVALID_UPDATE_RESTART');
      // Existing PostgreSQL/runner stay untouched during the healthcheck window.
    } else if (!resumeServices) {
      await prepareServices({node: process.execPath, tsx, args: buildSupervisorArguments(installRoot, 'services'), installRoot, env: childEnv});
    }
    server = spawnServer({node: process.execPath, tsx, args: buildSupervisorArguments(installRoot, 'server'), installRoot, env: childEnv});
    let resolveExit, rejectExit, hasExited = false;
    const exited = new Promise((resolve, reject) => { resolveExit = resolve; rejectExit = reject; });
    exited.catch(() => {});
    server.once('exit', code => { hasExited = true; resolveExit(code); });
    server.once('error', rejectExit);
    coordinator = createUpdateCoordinator({installRoot, server, releaseLock,
      onHandoff() { transferred = true; }, onRestartOld() { restartOld = true; },
      onError: error => console.error(error.message)});
    let lastUpdateTask = Promise.resolve();
    server.on('message', message => {
      const task = coordinator.handleMessage(message);
      if (['update-apply', 'quiescent', 'update-restart-old'].includes(message?.type)) lastUpdateTask = task;
      task.catch(error => console.error(`Update : ${error.message}`));
    });
    const base = `http://127.0.0.1:${port}`;
    let ready = false;
    for (let i = 0; i < 80 && !hasExited; i++) {
      try {
        const response = await fetch(`${base}/api/health`, {signal: AbortSignal.timeout(1000)});
        const health = response.ok ? await response.json() : null;
        if (health?.app === 'Ft_Next' && health.status === 'ok' && health.instanceId === instanceId) { ready = true; break; }
      } catch {}
      await delay(250);
    }
    if (!ready) {
      if (stopping) return;
      throw new Error('SERVER_START_TIMEOUT');
    }
    console.log(`Ft_Next est prêt : ${base}`);
    if (env.FT_NEXT_NO_BROWSER !== '1') openBrowser(base);
    await exited;
    // Await the whole handoff, including lock release. Merely seeing the
    // quiescent child exit is not proof that the helper was allowed to apply.
    await lastUpdateTask;
    if (coordinator.applying && !coordinator.handedOff) throw new Error('UPDATE_HANDOFF_INCOMPLETE');
  } finally {
    coordinator?.dispose();
    process.off('SIGINT', onSignal); process.off('SIGTERM', onSignal); process.off('message', onParentMessage);
    if (!transferred) {
      await stopSupervisedChild(server);
      await releaseLock();
    }
  }
  if (restartOld) {
    const nextEnv = {...env, FT_NEXT_NO_BROWSER: '1'};
    delete nextEnv.FT_NEXT_UPDATE_JOB_ID; delete nextEnv.FT_NEXT_EXPECTED_INSTANCE;
    return runSupervisor({installRoot, env: nextEnv, openBrowser, probePodman, prepareServices, spawnServer, resumeServices: true});
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runSupervisor().catch(error => { console.error(error.message); process.exitCode = 1; });
}
