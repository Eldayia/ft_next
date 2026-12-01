import {spawn, spawnSync} from 'node:child_process';
import {closeSync, existsSync, mkdirSync, openSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, statSync} from 'node:fs';
import {createServer} from 'node:net';
import {randomBytes} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {acquireInstallationProcessLock, abandonUpdateJob, assertJobId, atomicJSON, prepareUpdateHandoff, cancelUpdateHandoff, readUpdateJob} from './update-core.mjs';
import {podmanArgs, resolvePodmanTarget, usesPodmanMachine} from './podman-target.mjs';

// Persistent resource name: never rename it (see scripts/services.ts).
const DATABASE_CONTAINER = 'ft-next-db';
const INSTANCE_ID = /^[a-f0-9]{48}$/;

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
  const command = process.platform === 'win32' ? 'rundll32.exe' : process.platform === 'darwin' ? '/usr/bin/open' : 'xdg-open';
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
export function buildSupervisorArguments(installRoot, entry, platform = process.platform, distExists = file => existsSync(file)) {
  if (!['services', 'server'].includes(entry)) throw new Error('INVALID_SUPERVISOR_ENTRY');
  const paths = platform === 'win32' ? path.win32 : path.posix;
  // Storage preparation is plain MJS: always executed directly, no loader.
  if (entry === 'services') return [paths.join(installRoot, 'scripts', 'runtime-services.mjs')];
  // A packaged release runs its build directly; dev keeps the tsx fallback.
  const built = paths.join(installRoot, 'dist', 'server', 'index.js');
  if (distExists(built)) return [built];
  const tsx = paths.join(installRoot, 'node_modules', 'tsx', 'dist', 'loader.mjs');
  const script = paths.join(installRoot, 'src', 'server', 'index.ts');
  // Node interprets --import as a module specifier, not a native filesystem
  // argument. In particular C:\... is an unsupported "c:" URL scheme.
  return ['--import', pathToFileURL(tsx, {windows: platform === 'win32'}).href, script];
}
function defaultPrepareServices({node, args, installRoot, env}) {
  // Storage preparation only (no more PostgreSQL wait or image build), but a
  // one-time legacy migration may legitimately take minutes.
  const result = spawnSync(node, args, {
    cwd: installRoot, env, encoding: 'utf8', stdio: 'inherit', timeout: 300_000, windowsHide: true,
  });
  if (result.error || result.status !== 0) throw new Error('SERVICES_START_FAILED');
}
function defaultSpawnServer({node, args, installRoot, env}) {
  return spawn(node, args, {
    cwd: installRoot, env, stdio: ['ignore', 'inherit', 'inherit', 'ipc'], windowsHide: true,
  });
}
export async function runSupervisorForeground({
  installRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
  env = process.env, openBrowser = openSupervisorBrowser,
  // Module-level injection for tests/integrators, never selected by an HTTP
  // request or environment-provided command/path.
  prepareServices = defaultPrepareServices, spawnServer = defaultSpawnServer,
  resumeServices = false, stopDatabase = defaultStopDatabase,
} = {}) {
  installRoot = path.resolve(installRoot);
  const port = resolveSupervisorPort(env);
  const releaseLock = await acquireSupervisorLock(installRoot);
  let childEnvForStop = env;
  let server, coordinator, transferred = false, stopping = false, restartOld = false, explicitQuit = false, stateWritten = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    await stopSupervisedChild(server);
  };
  const onStopped = () => { stop().catch(error => console.error(error.message)); };
  // A signal is always a user quit: the updater stops this process through the
  // IPC 'supervisor-stop' message, never by signal.
  const onSignal = () => { explicitQuit = true; onStopped(); };
  const requestQuit = () => {
    if (!coordinator || coordinator.applying || coordinator.handedOff) return;
    explicitQuit = true; onStopped();
  };
  const onParentMessage = message => {
    if (message?.type === 'supervisor-stop') onStopped();
    if (message?.type === 'update-commit' && message.jobId === env.FT_NEXT_UPDATE_JOB_ID && server?.connected)
      server.send({type: 'update-commit', jobId: message.jobId});
  };
  process.on('SIGINT', onSignal); process.on('SIGTERM', onSignal); process.on('SIGHUP', onSignal); process.on('message', onParentMessage);
  try {
    await assertPortAvailable(port);
    if (stopping) return;
    // No Podman probe on boot: the runner target is validated lazily by the
    // server child at the first compilation, and a machine without Podman
    // never blocks the rest of the application.
    const instanceId = INSTANCE_ID.test(env.FT_NEXT_EXPECTED_INSTANCE ?? '')
      ? env.FT_NEXT_EXPECTED_INSTANCE : randomBytes(24).toString('hex');
    const childEnv = {...env, FT_NEXT_PORT: String(port), FT_NEXT_INSTANCE_ID: instanceId, FT_NEXT_MANAGED_LAUNCH: '1'};
    childEnvForStop = childEnv;
    const tsx = path.join(installRoot, 'node_modules', 'tsx', 'dist', 'loader.mjs');
    if (env.FT_NEXT_UPDATE_JOB_ID) {
      assertJobId(env.FT_NEXT_UPDATE_JOB_ID);
      const job = await readUpdateJob(installRoot, env.FT_NEXT_UPDATE_JOB_ID);
      if (job.phase !== 'checking') throw new Error('INVALID_UPDATE_RESTART');
      // Existing PostgreSQL/runner stay untouched during the healthcheck window.
    } else if (!resumeServices) {
      await prepareServices({node: process.execPath, tsx, args: buildSupervisorArguments(installRoot, 'services'), installRoot, env: childEnv});
    }
    // A quit received while services were starting must not leave an unstoppable server behind.
    if (stopping) return;
    server = spawnServer({node: process.execPath, tsx, args: buildSupervisorArguments(installRoot, 'server'), installRoot, env: childEnv});
    let resolveExit, rejectExit, hasExited = false;
    const exited = new Promise((resolve, reject) => { resolveExit = resolve; rejectExit = reject; });
    exited.catch(() => {});
    server.once('exit', code => { hasExited = true; resolveExit(code); });
    server.once('error', rejectExit);
    if (stopping) return;
    coordinator = createUpdateCoordinator({installRoot, server, releaseLock,
      onHandoff() { transferred = true; }, onRestartOld() { restartOld = true; },
      onError: error => console.error(error.message)});
    let lastUpdateTask = Promise.resolve();
    server.on('message', message => {
      if (message?.type === 'quit-request') { requestQuit(); return; }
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
    try {
      await atomicJSON(supervisorStatePath(installRoot), {schema: 1, pid: process.pid, port, instanceId});
      stateWritten = true;
    } catch (error) { console.warn(`État du superviseur non écrit : ${error.message}`); }
    console.log(`Ft_Next est prêt : ${base}`);
    if (env.FT_NEXT_NO_BROWSER !== '1') openBrowser(base);
    await exited;
    // Await the whole handoff, including lock release. Merely seeing the
    // quiescent child exit is not proof that the helper was allowed to apply.
    await lastUpdateTask;
    if (coordinator.applying && !coordinator.handedOff) throw new Error('UPDATE_HANDOFF_INCOMPLETE');
  } finally {
    coordinator?.dispose();
    process.off('SIGINT', onSignal); process.off('SIGTERM', onSignal); process.off('SIGHUP', onSignal); process.off('message', onParentMessage);
    if (stateWritten) removeSupervisorState(installRoot, process.pid);
    if (!transferred) {
      await stopSupervisedChild(server);
      // Only an explicit quit stops PostgreSQL; never an update hand-off or rollback restart.
      if (explicitQuit && !restartOld) {
        try { await stopDatabase({installRoot, env: childEnvForStop}); }
        catch (error) { console.error(`PostgreSQL non arrêté : ${error.message}`); }
      }
      await releaseLock();
    }
  }
  if (restartOld) {
    const nextEnv = {...env, FT_NEXT_NO_BROWSER: '1'};
    delete nextEnv.FT_NEXT_UPDATE_JOB_ID; delete nextEnv.FT_NEXT_EXPECTED_INSTANCE;
    return runSupervisorForeground({installRoot, env: nextEnv, openBrowser, prepareServices, spawnServer, resumeServices: true, stopDatabase});
  }
}
export function supervisorStatePath(installRoot) { return path.join(installRoot, '.local', 'supervisor.json'); }
export function readSupervisorState(installRoot) {
  try {
    const file = supervisorStatePath(installRoot);
    if (statSync(file).size > 4096) return null;
    const state = JSON.parse(readFileSync(file, 'utf8'));
    if (state?.schema !== 1 || !Number.isSafeInteger(state.pid) || state.pid <= 0 ||
        !Number.isInteger(state.port) || state.port < 1 || state.port > 65535 ||
        !INSTANCE_ID.test(state.instanceId ?? '')) return null;
    return state;
  } catch { return null; }
}
function removeSupervisorState(installRoot, pid) {
  try { if (readSupervisorState(installRoot)?.pid === pid) rmSync(supervisorStatePath(installRoot), {force: true}); } catch {}
}
function readLockOwnerPid(installRoot) {
  try {
    const owner = JSON.parse(readFileSync(path.join(installRoot, '.local', 'supervisor.lock', 'owner.json'), 'utf8'));
    return Number.isSafeInteger(owner.pid) && owner.pid > 0 ? owner.pid : null;
  } catch { return null; }
}
function processAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; }
}
async function probeHealth(port, fetchImpl) {
  try {
    const response = await fetchImpl(`http://127.0.0.1:${port}/api/health`, {signal: AbortSignal.timeout(1000)});
    const health = response.ok ? await response.json() : null;
    return health?.app === 'Ft_Next' && health.status === 'ok' ? health : null;
  } catch { return null; }
}
// true: the process runs this installation's scripts/supervisor.mjs; false: it
// does not; null: no proof is possible on this platform (never a reason to kill).
export function verifySupervisorProcess(pid, installRoot, platform = process.platform) {
  if (platform !== 'linux') return null;
  const real = value => { try { return realpathSync(value); } catch { return path.resolve(value); } };
  let args, cwd;
  try {
    args = readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').filter(Boolean);
    try { cwd = readlinkSync(`/proc/${pid}/cwd`); } catch { cwd = undefined; }
  } catch { return false; }
  const expected = path.join(real(installRoot), 'scripts', 'supervisor.mjs');
  return args.some(arg => path.isAbsolute(arg) ? real(arg) === expected : cwd !== undefined && real(path.resolve(cwd, arg)) === expected);
}
// A live instance owns the supervisor lock and answers /api/health. Without
// supervisor.json (a supervisor started before this file existed, or still
// starting) the configured port is probed, but only when the lock owner is
// provably this installation's supervisor (when the platform can tell).
export async function findLiveInstance({installRoot, env = process.env, fetchImpl = fetch, verify = verifySupervisorProcess} = {}) {
  installRoot = path.resolve(installRoot);
  const pid = readLockOwnerPid(installRoot);
  if (!pid || !processAlive(pid)) return null;
  const state = readSupervisorState(installRoot);
  if (state?.pid === pid) {
    const health = await probeHealth(state.port, fetchImpl);
    return health?.instanceId === state.instanceId ? {pid, port: state.port, instanceId: state.instanceId} : null;
  }
  if (verify(pid, installRoot) === false) return null;
  let port;
  try { port = resolveSupervisorPort(env); } catch { return null; }
  const health = await probeHealth(port, fetchImpl);
  return health ? {pid, port, instanceId: health.instanceId} : null;
}

function sameInstallation(left, right) {
  const resolve = value => { try { return realpathSync(value); } catch { return path.resolve(value); } };
  const [a, b] = [resolve(left), resolve(right)];
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}
// podman stop only: the container, its volume and the data are never removed.
// The container is stopped only when it is labelled with this installation.
// A fresh SQLite-only root carries none of the legacy fingerprints: stopping
// makes zero Podman calls there.
const LEGACY_FINGERPRINTS = ['db.json', 'db.json.migrated', 'migrated-from-postgres.json'];
export async function defaultStopDatabase({installRoot, env = process.env, run} = {}) {
  const local = path.join(path.resolve(String(installRoot)), '.local');
  if (!LEGACY_FINGERPRINTS.some(name => existsSync(path.join(local, name)))) return false;
  // Windows/macOS drive a local VM through a connection that must be proven
  // local: resolve and validate it on demand instead of failing on a missing
  // environment value.
  const podmanEnv = {...env};
  if (usesPodmanMachine() && !podmanEnv.FT_NEXT_PODMAN_CONNECTION) {
    const target = resolvePodmanTarget({env: podmanEnv});
    if (target.connection) podmanEnv.FT_NEXT_PODMAN_CONNECTION = target.connection;
    else delete podmanEnv.FT_NEXT_PODMAN_CONNECTION;
  }
  run ??= args => spawnSync('podman', podmanArgs(args, podmanEnv), {encoding: 'utf8', timeout: 45_000, windowsHide: true});
  const owner = run(['inspect', '--format', '{{index .Config.Labels "app.ft_next"}}', DATABASE_CONTAINER]);
  if (owner.error || owner.status !== 0) return false;
  const label = String(owner.stdout ?? '').trim();
  if (!label || !sameInstallation(label, installRoot)) return false;
  const stopped = run(['stop', '-t', '10', DATABASE_CONTAINER]);
  if (stopped.error || stopped.status !== 0) throw new Error('DATABASE_STOP_FAILED');
  return true;
}

export function shouldDetach(env = process.env, {resumeServices = false} = {}) {
  return !(env.FT_NEXT_UPDATE_JOB_ID || resumeServices || env.FT_NEXT_FOREGROUND === '1' || env.FT_NEXT_SUPERVISOR_ROLE === 'daemon');
}
export async function runSupervisor(options = {}) {
  const env = options.env ?? process.env;
  const detach = options.detach ?? shouldDetach(env, options);
  const {detach: _detach, ...rest} = options;
  return detach ? launchDetachedSupervisor(rest) : runSupervisorForeground(rest);
}

const LOG_ROTATION_BYTES = 2 * 1024 * 1024;
export function supervisorLogPath(installRoot) { return path.join(installRoot, '.local', 'logs', 'supervisor.log'); }
function openSupervisorLog(installRoot) {
  const file = supervisorLogPath(installRoot);
  mkdirSync(path.dirname(file), {recursive: true, mode: 0o700});
  try { if (statSync(file).size > LOG_ROTATION_BYTES) renameSync(file, `${file}.1`); } catch {}
  const fd = openSync(file, 'a', 0o600);
  return {fd, file, offset: statSync(file).size};
}
function logLines(file, offset) {
  try { return readFileSync(file, 'utf8').slice(offset).split(/\r?\n/); } catch { return []; }
}
export function summarizeLog(lines) {
  const text = lines.map(line => line.trimEnd()).filter(line => line && !/^\s*at\s/.test(line) && !/^\s*[\^~]+\s*$/.test(line));
  return text.slice(-5).map(line => line.slice(0, 200));
}
export class LaunchError extends Error {
  constructor(code, {logPath, tail = []} = {}) { super(code); this.code = code; this.logPath = logPath; this.tail = tail; }
}
const markup = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
// AppleScript source is constant: title and message are passed as argv items.
export const MACOS_ALERT_SCRIPT = ['on run argv', 'display alert (item 1 of argv) message (item 2 of argv) as critical', 'end run'];
function notifyCommands(title, message, platform) {
  if (platform === 'darwin') return [
    {command: '/usr/bin/osascript', args: [...MACOS_ALERT_SCRIPT.flatMap(line => ['-e', line]), title, message]},
  ];
  if (platform === 'linux') return [
    // notify-send and kdialog interpret markup in the body; zenity is told not to.
    {command: 'notify-send', args: ['-a', 'Ft_Next', '-u', 'critical', '--', title, markup(message)], wait: true},
    {command: 'zenity', args: ['--error', '--no-markup', '--title', title, '--text', message]},
    {command: 'kdialog', args: ['--title', title, '--error', markup(message)]},
  ];
  if (platform === 'win32') {
    // No text is embedded in the script: title and message travel through the environment.
    const script = "Add-Type -AssemblyName System.Windows.Forms; [void][System.Windows.Forms.MessageBox]::Show($env:FT_NEXT_MSG, $env:FT_NEXT_TITLE, 'OK', 'Error')";
    const root = process.env.SystemRoot || 'C:\\Windows';
    return [{command: path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      args: ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
      env: {FT_NEXT_MSG: message, FT_NEXT_TITLE: title}}];
  }
  return [];
}
// Never uses a shell; the first available tool wins. Failure to notify is silent.
export async function defaultNotify({title, message, spawnImpl = spawn, platform = process.platform}) {
  for (const {command, args, wait, env} of notifyCommands(title, message, platform)) {
    const outcome = await new Promise(resolve => {
      let child;
      try { child = spawnImpl(command, args, {stdio: 'ignore', windowsHide: true, detached: !wait, ...(env && {env: {...process.env, ...env}})}); }
      catch { resolve(false); return; }
      child.once('error', () => resolve(false));
      if (wait) {
        const timer = setTimeout(() => resolve(true), 3000);
        child.once('exit', code => { clearTimeout(timer); resolve(code === 0); });
      } else child.once('spawn', () => { child.unref?.(); resolve(true); });
    });
    if (outcome) return true;
  }
  return false;
}
function errorReport(error) {
  const lines = [`Code : ${error.code ?? error.message}`, ...(error.tail ?? [])];
  if (error.logPath) lines.push(`Journal : ${error.logPath}`);
  return lines.join('\n');
}
async function reportLaunchFailure(error, {env, notify, stderr = process.stderr}) {
  try { stderr.write(`${errorReport(error)}\n`); } catch {}
  // A desktop launch has no terminal; Windows shortcuts run in a minimized console.
  const gui = env.FT_NEXT_NOTIFY === '1' || (env.FT_NEXT_NOTIFY !== '0' && (process.platform === 'win32' || !stderr.isTTY));
  if (gui) await notify({title: 'Ft_Next n’a pas pu démarrer', message: errorReport(error)}).catch(() => {});
}

export async function launchDetachedSupervisor({
  installRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
  env = process.env, openBrowser = openSupervisorBrowser, notify = defaultNotify,
  fetchImpl = fetch, daemonEntry, spawnDaemon = spawn, verify = verifySupervisorProcess,
  startTimeoutMs = 360_000, ownerlessGraceMs = 5000, pollMs = 250,
} = {}) {
  installRoot = path.resolve(installRoot);
  const open = base => { if (env.FT_NEXT_NO_BROWSER !== '1') openBrowser(base); };
  const lockDirectory = path.join(installRoot, '.local', 'supervisor.lock');
  try {
    const port = resolveSupervisorPort(env);
    const live = await findLiveInstance({installRoot, env, fetchImpl, verify});
    if (live) { open(`http://127.0.0.1:${live.port}`); return; }
    const deadline = Date.now() + startTimeoutMs;
    let relaunched = false;
    for (;;) {
      const instanceId = randomBytes(24).toString('hex');
      const log = openSupervisorLog(installRoot);
      let child, exitCode, spawnError;
      // An IPC channel would tie the daemon to this short-lived process and to update hand-offs.
      const daemonEnv = {...env, FT_NEXT_EXPECTED_INSTANCE: instanceId, FT_NEXT_NO_BROWSER: '1', FT_NEXT_SUPERVISOR_ROLE: 'daemon'};
      delete daemonEnv.NODE_CHANNEL_FD; delete daemonEnv.NODE_CHANNEL_SERIALIZATION_MODE;
      try {
        child = spawnDaemon(process.execPath, [daemonEntry ?? path.join(installRoot, 'scripts', 'supervisor.mjs')], {
          cwd: installRoot, detached: true, windowsHide: true, stdio: ['ignore', log.fd, log.fd],
          env: daemonEnv,
        });
      } finally { closeSync(log.fd); }
      child.once('error', error => { spawnError = error; });
      child.once('exit', code => { exitCode = code ?? 1; });
      const fail = code => new LaunchError(code, {logPath: log.file, tail: summarizeLog(logLines(log.file, log.offset))});
      for (;;) {
        if (spawnError) throw fail('SUPERVISOR_SPAWN_FAILED');
        const health = await probeHealth(port, fetchImpl);
        if (health?.instanceId === instanceId) { child.unref(); open(`http://127.0.0.1:${port}`); announce(port); return; }
        if (exitCode !== undefined) break;
        if (Date.now() >= deadline) {
          try { child.kill(); } catch {}
          throw fail('SERVER_START_TIMEOUT');
        }
        await delay(pollMs);
      }
      const lines = logLines(log.file, log.offset);
      const codes = lines.filter(line => /^[A-Z][A-Z0-9_]{2,}$/.test(line.trim())).map(line => line.trim());
      const code = codes.at(-1) ?? 'SUPERVISOR_EXITED';
      // A concurrent launch (double click) owns the lock, or was creating it
      // (owner.json not written yet): wait for it as long as its process lives.
      const lostRace = code === 'INSTALLATION_BUSY' || lines.some(line => /ENOENT.*owner\.json/.test(line));
      if (!lostRace) throw fail(code);
      let ownerlessSince;
      for (;;) {
        const other = await findLiveInstance({installRoot, env, fetchImpl, verify});
        if (other) { open(`http://127.0.0.1:${other.port}`); return; }
        const owner = readLockOwnerPid(installRoot);
        if (owner && owner !== child.pid && processAlive(owner)) ownerlessSince = undefined;
        else if (!owner && existsSync(lockDirectory)) ownerlessSince ??= Date.now();
        else break;
        if (ownerlessSince !== undefined && Date.now() - ownerlessSince >= ownerlessGraceMs) break;
        if (Date.now() >= deadline) throw fail('SERVER_START_TIMEOUT');
        await delay(pollMs);
      }
      // The lock was released without a live instance (e.g. relaunch right after Quit): try once more.
      if (relaunched) throw fail(code);
      relaunched = true;
    }
  } catch (error) {
    await reportLaunchFailure(error, {env, notify});
    throw error;
  }
}
function announce(port) {
  console.log(`Ft_Next est prêt : http://127.0.0.1:${port} (arrière-plan ; Quitter depuis l’interface ou « supervisor.mjs --stop »)`);
}

// Opens the running instance, if any. Exit status tells launch-desktop.sh whether one exists.
export async function openRunningInstance({installRoot, env = process.env, openBrowser = openSupervisorBrowser, fetchImpl = fetch} = {}) {
  const live = await findLiveInstance({installRoot, env, fetchImpl});
  if (!live) return false;
  if (env.FT_NEXT_NO_BROWSER !== '1') openBrowser(`http://127.0.0.1:${live.port}`);
  return true;
}

// Ask the running instance to quit through its own API (no session cookie needed;
// Host/Origin are checked by the server), then wait for the supervisor to exit.
// Any HTTP answer other than 202 is a refusal and never leads to a signal.
// SIGTERM is only sent when nothing answers AND the lock owner is provably this
// installation's supervisor; otherwise the lock is reported as stale.
export async function stopSupervisor({
  installRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
  env = process.env, fetchImpl = fetch, timeoutMs = 90_000, pollMs = 200, kill = process.kill.bind(process),
  verify = verifySupervisorProcess,
} = {}) {
  installRoot = path.resolve(installRoot);
  const pid = readLockOwnerPid(installRoot);
  if (!pid || !processAlive(pid)) return false;
  const state = readSupervisorState(installRoot);
  let accepted = false;
  // A supervisor without supervisor.json predates the quit route: nothing to ask.
  if (state?.pid === pid) {
    const origin = `http://127.0.0.1:${state.port}`;
    let response;
    try {
      response = await fetchImpl(`${origin}/api/app/quit`, {
        method: 'POST', headers: {'Content-Type': 'application/json', Origin: origin}, body: '{}',
        signal: AbortSignal.timeout(5000),
      });
    } catch {}
    if (response) {
      if (response.status !== 202) throw new Error([409, 503].includes(response.status) ? 'QUIT_BUSY' : 'QUIT_UNAVAILABLE');
      accepted = true;
    }
  }
  if (!accepted) {
    if (verify(pid, installRoot) !== true) throw new Error('QUIT_STALE_LOCK');
    kill(pid, 'SIGTERM');
  }
  const deadline = Date.now() + timeoutMs;
  while (processAlive(pid)) {
    if (Date.now() >= deadline) throw new Error('QUIT_TIMEOUT');
    await delay(pollMs);
  }
  return true;
}

const STOP_FAILURES = {
  QUIT_BUSY: 'Ft_Next ne peut pas se fermer maintenant : une mise à jour ou un exercice est en cours. Réessayer dans un instant.',
  QUIT_UNAVAILABLE: 'Ft_Next n’accepte pas la fermeture depuis ce mode de lancement.',
  QUIT_STALE_LOCK: 'Le verrou de Ft_Next ne correspond à aucun superviseur identifiable ; rien n’a été arrêté.',
  QUIT_TIMEOUT: 'Ft_Next n’a pas terminé sa fermeture dans le délai imparti.',
};
export async function runStopCommand({stop = stopSupervisor, notify = defaultNotify, stderr = process.stderr, stdout = process.stdout} = {}) {
  try {
    const stopped = await stop();
    stdout.write(`${stopped ? 'Ft_Next est arrêté.' : 'Ft_Next n’est pas lancé.'}\n`);
    return 0;
  } catch (error) {
    stderr.write(`${error.message}\n`);
    if (!stderr.isTTY) {
      const message = `${STOP_FAILURES[error.message] ?? 'La fermeture de Ft_Next a échoué.'}\nCode : ${error.message}`;
      await notify({title: 'Ft_Next ne s’est pas fermé', message}).catch(() => {});
    }
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const flag = process.argv[2];
  const main = flag === '--stop'
    ? runStopCommand().then(code => { process.exitCode = code; })
    : flag === '--open'
      ? openRunningInstance({installRoot: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')})
        .then(found => { process.exitCode = found ? 0 : 1; })
      // Direct execution is always foreground: update restarts and rollbacks rely on it.
      : runSupervisorForeground();
  main.catch(error => { console.error(error.message); process.exitCode = 1; });
}
