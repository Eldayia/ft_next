import {spawnSync} from 'node:child_process';
import path from 'node:path';

const OVERRIDES = ['CONTAINER_HOST', 'CONTAINER_CONNECTION', 'CONTAINER_SSHKEY',
  'PODMAN_CONNECTIONS_CONF', 'CONTAINERS_CONF', 'CONTAINERS_CONF_OVERRIDE'];
function checkedJSON(result) {
  if (result.error || result.status !== 0) throw new Error('PODMAN_PROBE_FAILED');
  try { return JSON.parse(result.stdout); } catch { throw new Error('PODMAN_PROBE_INVALID'); }
}
// Windows and macOS have no local engine: Podman always drives a local VM
// (podman machine) through an SSH connection that must be proven local.
export const usesPodmanMachine = (platform = process.platform) => platform === 'win32' || platform === 'darwin';
function normalizedFile(value, platform) {
  if (typeof value !== 'string' || !value) throw new Error('PODMAN_IDENTITY_MISSING');
  return platform === 'win32' ? path.win32.normalize(value).toLowerCase() : path.posix.normalize(value);
}
function validateWindowsEndpoint(machine, connection, {allowStopped = false, platform = 'win32'} = {}) {
  if (!machine || !connection || typeof machine.Name !== 'string' || !machine.Name ||
      !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(machine.Name) ||
      typeof machine.Rootful !== 'boolean' ||
      !['running', ...(allowStopped ? ['stopped'] : [])].includes(machine.State?.toLowerCase()) || typeof connection.Name !== 'string' ||
      !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(connection.Name))
    throw new Error('PODMAN_LOCAL_MACHINE_REQUIRED');
  // Never infer locality from a friendly connection name or its Default flag.
  const uri = new URL(connection.URI);
  const ssh = machine.SSHConfig;
  const user = machine.Rootful === true ? 'root' : ssh?.RemoteUsername;
  if (uri.protocol !== 'ssh:' || !['127.0.0.1', 'localhost', '[::1]'].includes(uri.hostname) ||
      uri.password || uri.search || uri.hash || !ssh || !Number.isInteger(ssh.Port) ||
      ssh.Port < 1 || ssh.Port > 65535 || Number(uri.port || 22) !== ssh.Port ||
      decodeURIComponent(uri.username) !== user ||
      normalizedFile(connection.Identity, platform) !== normalizedFile(ssh.IdentityPath, platform))
    throw new Error('PODMAN_REMOTE_CONNECTION_REFUSED');
  const socket = decodeURIComponent(uri.pathname);
  if (machine.Rootful ? socket !== '/run/podman/podman.sock' : !/^\/run\/user\/[1-9]\d*\/podman\/podman\.sock$/.test(socket))
    throw new Error('PODMAN_MACHINE_SOCKET_MISMATCH');
  return {connection: connection.Name, argsPrefix: ['--connection', connection.Name], machine: machine.Name};
}
export function validateWindowsMachineConnection(machine, connection, {allowStopped = false, uid, platform = 'win32'} = {}) {
  const target = validateWindowsEndpoint(machine, connection, {allowStopped, platform});
  if (!machine.Rootful) {
    // InspectInfo has NO UID field. This value must come from the fixed local
    // machine SSH probe below, never from the connection URI or invented metadata.
    if (!Number.isSafeInteger(uid) || uid <= 0 ||
        decodeURIComponent(new URL(connection.URI).pathname) !== `/run/user/${uid}/podman/podman.sock`)
      throw new Error('PODMAN_MACHINE_SOCKET_MISMATCH');
  }
  return target;
}
export function resolvePodmanTarget({
  platform = process.platform, env = process.env,
  run = (args, timeout = 10_000) => spawnSync('podman', args, {encoding: 'utf8', timeout, windowsHide: true}),
  probeUID = machineName => {
    // Official syntax: podman machine ssh [name] [command [arg ...]].
    // Machine name is validated before this call. No shell or configurable command.
    const result = run(['machine', 'ssh', machineName, 'id', '-u']);
    if (result.error || result.status !== 0 || !/^[1-9]\d*\s*$/.test(result.stdout))
      throw new Error('PODMAN_MACHINE_UID_PROBE_FAILED');
    const uid = Number(result.stdout.trim());
    if (!Number.isSafeInteger(uid)) throw new Error('PODMAN_MACHINE_UID_PROBE_FAILED');
    return uid;
  },
} = {}) {
  if (OVERRIDES.some(name => env[name])) throw new Error('PODMAN_CONNECTION_OVERRIDE_REFUSED');
  if (!usesPodmanMachine(platform)) {
    const result = run(['info', '--format', '{{.Host.ServiceIsRemote}}']);
    if (result.error || result.status !== 0 || result.stdout.trim().toLowerCase() !== 'false')
      throw new Error('PODMAN_LOCAL_ENGINE_REQUIRED');
    return {argsPrefix: []};
  }
  const machines = checkedJSON(run(['machine', 'list', '--format', 'json']));
  const connections = checkedJSON(run(['system', 'connection', 'list', '--format', 'json']));
  if (!Array.isArray(machines) || !Array.isArray(connections)) throw new Error('PODMAN_PROBE_INVALID');
  const candidates = [], stopped = [];
  for (const summary of machines) {
    if (typeof summary.Name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(summary.Name)) continue;
    const result = checkedJSON(run(['machine', 'inspect', summary.Name]));
    if (!Array.isArray(result) || result.length !== 1 || result[0].Name !== summary.Name) throw new Error('PODMAN_PROBE_INVALID');
    const machine = result[0];
    if (!['running', 'stopped'].includes(machine.State?.toLowerCase())) continue;
    for (const connection of connections) {
      if (env.FT_NEXT_PODMAN_CONNECTION && connection.Name !== env.FT_NEXT_PODMAN_CONNECTION) continue;
      try {
        const target = validateWindowsEndpoint(machine, connection, {allowStopped: true, platform});
        (machine.State.toLowerCase() === 'running' ? candidates : stopped).push({target, machine, connection});
      } catch {}
    }
  }
  // Multiple plausible endpoints must be selected explicitly, not by mutable global defaults.
  if (!candidates.length && stopped.length === 1) {
    // Starting an existing, endpoint-validated local VM is allowed on explicit
    // application launch. Never create a VM or start an unverified connection.
    const target = stopped[0].target, started = run(['machine', 'start', target.machine], 120_000);
    if (started.error || started.status !== 0) throw new Error('PODMAN_MACHINE_START_FAILED');
    const inspected = checkedJSON(run(['machine', 'inspect', target.machine]));
    const refreshed = checkedJSON(run(['system', 'connection', 'list', '--format', 'json']));
    if (!Array.isArray(inspected) || inspected.length !== 1 || inspected[0].Name !== target.machine || !Array.isArray(refreshed))
      throw new Error('PODMAN_PROBE_INVALID');
    const matches = refreshed.filter(connection => connection.Name === target.connection);
    if (matches.length !== 1) throw new Error('PODMAN_LOCAL_MACHINE_AMBIGUOUS');
    const validated = validateWindowsEndpoint(inspected[0], matches[0], {platform});
    candidates.push({target: validated, machine: inspected[0], connection: matches[0]});
  }
  if (candidates.length !== 1) throw new Error('PODMAN_LOCAL_MACHINE_AMBIGUOUS');
  const selected = candidates[0];
  const uid = selected.machine.Rootful ? undefined : probeUID(selected.machine.Name);
  const target = validateWindowsMachineConnection(selected.machine, selected.connection, {uid, platform});
  const probe = run([...target.argsPrefix, 'info', '--format', '{{.Host.ServiceIsRemote}}']);
  if (probe.error || probe.status !== 0 || probe.stdout.trim().toLowerCase() !== 'true')
    throw new Error('PODMAN_PROBE_FAILED');
  return target;
}
export function podmanArgs(args, env = process.env, platform = process.platform) {
  if (!usesPodmanMachine(platform)) return [...args];
  const name = env.FT_NEXT_PODMAN_CONNECTION;
  if (typeof name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(name))
    throw new Error('PODMAN_VALIDATED_CONNECTION_REQUIRED');
  return ['--connection', name, ...args];
}
