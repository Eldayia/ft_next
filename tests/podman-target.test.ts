import test from 'node:test';
import assert from 'node:assert/strict';
import {resolvePodmanTarget, validateWindowsMachineConnection, podmanArgs} from '../scripts/podman-target.mjs';

// Official InspectInfo shape deliberately has NO UID property.
const machine = {Name: 'podman-machine-default', State: 'running', Rootful: false,
  SSHConfig: {Port: 53120, RemoteUsername: 'user', IdentityPath: 'C:\\Users\\Alice\\.ssh\\podman'}};
const connection = {Name: 'podman-machine-default', URI: 'ssh://user@127.0.0.1:53120/run/user/1000/podman/podman.sock',
  Identity: 'C:\\Users\\Alice\\.ssh\\podman', Default: true};
const json = (value: unknown) => ({status: 0, stdout: JSON.stringify(value)});

test('Linux accepts only a proven local engine and rejects connection overrides', () => {
  assert.deepEqual(resolvePodmanTarget({platform: 'linux', env: {}, run: () => ({status: 0, stdout: 'false\n'})}), {argsPrefix: []});
  for (const stdout of ['true', 'unknown', '']) assert.throws(() => resolvePodmanTarget({
    platform: 'linux', env: {}, run: () => ({status: 0, stdout}),
  }), /LOCAL_ENGINE/);
  assert.throws(() => resolvePodmanTarget({platform: 'linux', env: {CONTAINER_HOST: 'ssh://attacker'}}), /OVERRIDE/);
  assert.throws(() => resolvePodmanTarget({platform: 'win32', env: {PODMAN_CONNECTIONS_CONF: 'evil'}}), /OVERRIDE/);
});
test('Windows validates machine identity, loopback, port, SSH key, user and socket', () => {
  assert.deepEqual(validateWindowsMachineConnection(machine, connection, {uid: 1000}), {
    connection: connection.Name, argsPrefix: ['--connection', connection.Name], machine: machine.Name,
  });
  for (const URI of [
    'ssh://user@example.com:53120/run/user/1000/podman/podman.sock',
    'ssh://user@127.0.0.1:53121/run/user/1000/podman/podman.sock',
    'ssh://root@127.0.0.1:53120/run/user/1000/podman/podman.sock',
    'ssh://user:secret@127.0.0.1:53120/run/user/1000/podman/podman.sock',
    'ssh://user@127.0.0.1:53120/run/user/999/podman/podman.sock',
    'tcp://127.0.0.1:53120',
  ]) assert.throws(() => validateWindowsMachineConnection(machine, {...connection, URI}, {uid: 1000}), /./, URI);
  assert.throws(() => validateWindowsMachineConnection(machine, {...connection, Identity: 'C:\\other-key'}));
  assert.throws(() => validateWindowsMachineConnection({...machine, State: 'stopped'}, connection));
  const rootful = {...machine, Rootful: true};
  assert.equal(validateWindowsMachineConnection(rootful, {...connection,
    URI: 'ssh://root@127.0.0.1:53120/run/podman/podman.sock'}).connection, connection.Name);
});
test('Windows selects a verified local machine, never the remote global default', () => {
  const calls: string[][] = [];
  const remote = {...connection, Name: 'remote', Default: true, URI: 'ssh://user@evil:53120/run/user/1000/podman/podman.sock'};
  const target = resolvePodmanTarget({platform: 'win32', env: {}, run: args => {
    calls.push(args);
    if (args[0] === 'machine' && args[1] === 'list') return json([{Name: machine.Name, Running: true}]);
    if (args[0] === 'machine' && args[1] === 'inspect') return json([machine]);
    if (args[0] === 'system') return json([remote, {...connection, Default: false}]);
    if (args[0] === 'machine' && args[1] === 'ssh') return {status: 0, stdout: '1000\n'};
    return {status: 0, stdout: 'true'};
  }});
  assert.equal(target.connection, connection.Name);
  assert.deepEqual(calls.find(args => args[1] === 'ssh'), ['machine', 'ssh', machine.Name, 'id', '-u']);
  assert.deepEqual(calls.at(-1)?.slice(0, 2), ['--connection', connection.Name]);
});
test('rootless UID is independently probed; official rootful inspect needs no UID at all', () => {
  const runFor = (inspected: unknown, candidate: unknown) => (args: string[]) => {
    if (args[0] === 'machine' && args[1] === 'list') return json([{Name: machine.Name, Running: true}]);
    if (args[0] === 'machine' && args[1] === 'inspect') return json([inspected]);
    if (args[0] === 'system') return json([candidate]);
    return {status: 0, stdout: 'true'};
  };
  assert.throws(() => resolvePodmanTarget({
    platform: 'win32', env: {}, run: runFor(machine, connection), probeUID: () => 1001,
  }), /SOCKET_MISMATCH/);
  assert.throws(() => validateWindowsMachineConnection({...machine, UID: 1000}, connection), /SOCKET_MISMATCH/);
  assert.equal(resolvePodmanTarget({
    platform: 'win32', env: {}, run: runFor(machine, connection), probeUID: () => 1000,
  }).connection, connection.Name);
  assert.equal(resolvePodmanTarget({
    platform: 'win32', env: {}, run: runFor({...machine, Rootful: true}, {
      ...connection, URI: 'ssh://root@127.0.0.1:53120/run/podman/podman.sock',
    }),
    probeUID: () => { throw new Error('rootful must not probe UID'); },
  }).connection, connection.Name);
  let probes = 0;
  assert.throws(() => resolvePodmanTarget({
    platform: 'win32', env: {}, run: runFor(machine, {...connection, URI: connection.URI.replace('127.0.0.1', 'evil.example')}),
    probeUID: () => { probes++; return 1000; },
  }));
  assert.equal(probes, 0, 'unverified endpoints must not trigger SSH');
});
test('ambiguous/missing machine endpoints are rejected; explicit validated selection works', () => {
  const second = {...connection, Name: 'second'};
  const run = (args: string[]) => {
    if (args[0] === 'machine' && args[1] === 'list') return json([{Name: machine.Name, Running: true}]);
    if (args[0] === 'machine' && args[1] === 'inspect') return json([machine]);
    if (args[0] === 'machine' && args[1] === 'ssh') return {status: 0, stdout: '1000\n'};
    if (args[0] === 'system') return json([connection, second]);
    return {status: 0, stdout: 'true'};
  };
  assert.throws(() => resolvePodmanTarget({platform: 'win32', env: {}, run}), /AMBIGUOUS/);
  assert.equal(resolvePodmanTarget({platform: 'win32', env: {FT_NEXT_PODMAN_CONNECTION: 'second'}, run}).connection, 'second');
  assert.throws(() => resolvePodmanTarget({platform: 'win32', env: {FT_NEXT_PODMAN_CONNECTION: 'missing'}, run}), /AMBIGUOUS/);
});
test('services/runner get an explicit connection argument, never a shell command', () => {
  assert.deepEqual(podmanArgs(['run', '--rm'], {FT_NEXT_PODMAN_CONNECTION: 'local'}, 'win32'),
    ['--connection', 'local', 'run', '--rm']);
  assert.deepEqual(podmanArgs(['info'], {}, 'linux'), ['info']);
  assert.throws(() => podmanArgs(['run'], {}, 'win32'), /VALIDATED/);
  assert.throws(() => podmanArgs(['run'], {FT_NEXT_PODMAN_CONNECTION: 'x; touch evil'}, 'win32'));
});
test('only a previously validated stopped local VM can be started, then connection is revalidated', () => {
  let started = false;
  const calls: string[][] = [];
  const run = (args: string[]) => {
    calls.push(args);
    if (args[0] === 'machine' && args[1] === 'list') return json([{Name: machine.Name, Running: false}]);
    if (args[0] === 'machine' && args[1] === 'start') { started = true; return {status: 0, stdout: ''}; }
    if (args[0] === 'machine' && args[1] === 'inspect') return json([{...machine, State: started ? 'running' : 'stopped'}]);
    if (args[0] === 'machine' && args[1] === 'ssh') return {status: 0, stdout: '1000\n'};
    if (args[0] === 'system') return json([connection]);
    return {status: 0, stdout: 'true'};
  };
  assert.equal(resolvePodmanTarget({platform: 'win32', env: {}, run}).connection, connection.Name);
  assert.deepEqual(calls.find(args => args[1] === 'start'), ['machine', 'start', machine.Name]);
  let untrustedStarts = 0;
  assert.throws(() => resolvePodmanTarget({platform: 'win32', env: {}, run: args => {
    if (args[0] === 'machine' && args[1] === 'list') return json([{Name: machine.Name, Running: false}]);
    if (args[0] === 'machine' && args[1] === 'start') untrustedStarts++;
    if (args[0] === 'machine') return json([{...machine, State: 'stopped'}]);
    return json([{...connection, URI: connection.URI.replace('127.0.0.1', 'evil.example')}]);
  }}), /AMBIGUOUS/);
  assert.equal(untrustedStarts, 0);
});
