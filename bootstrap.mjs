// Stable protocol-1 entry point. Do not import replaceable application code before recovery.
import {spawn} from 'node:child_process';
import {lstat, mkdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

async function optionalStat(file) {
  try { return await lstat(file); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}
async function safeJSON(file) {
  const stat = await lstat(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 256 * 1024) throw new Error('UNSAFE_BOOTSTRAP_METADATA');
  return JSON.parse(await readFile(file, 'utf8'));
}
async function safeDirectory(directory) {
  const root = path.parse(directory).root;
  let current = root;
  for (const part of directory.slice(root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    const stat = await lstat(current);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('UNSAFE_BOOTSTRAP_DIRECTORY');
  }
}
async function waitChild(command, args, options) {
  await new Promise((resolve, reject) => {
    const child = spawn(command, args, options);
    child.once('error', reject);
    child.once('exit', code => code === 0 ? resolve() : reject(new Error('BOOTSTRAP_CHILD_FAILED')));
  });
}
export async function runBootstrap(installRoot = path.dirname(fileURLToPath(import.meta.url))) {
  const root = path.resolve(installRoot);
  await safeDirectory(root);
  const local = path.join(root, '.local');
  await mkdir(local, {recursive: true, mode: 0o700}); await safeDirectory(local);
  const recovery = path.join(local, 'updates', 'recovery.json');
  if (await optionalStat(recovery)) {
    await safeDirectory(path.dirname(recovery));
    // A live supervisor/helper owns recovery. Never roll files back underneath it.
    for (const lock of [path.join(local, 'supervisor.lock'), path.join(local, 'updater.lock')]) {
      if (await optionalStat(lock)) {
        await safeDirectory(lock);
        const owner = await safeJSON(path.join(lock, 'owner.json'));
        if (!Number.isSafeInteger(owner.pid) || owner.pid <= 0) throw new Error('INSTALLATION_BUSY');
        try { process.kill(owner.pid, 0); throw new Error('INSTALLATION_BUSY'); }
        catch (error) { if (error.code !== 'ESRCH') throw new Error('INSTALLATION_BUSY'); }
      }
    }
    const marker = await safeJSON(recovery);
    if (marker.schema !== 1 || !/^[a-f0-9]{32}$/.test(marker.jobId)) throw new Error('INVALID_RECOVERY_MARKER');
    const helperDirectory = path.join(local, 'updates', marker.jobId, 'helper');
    await safeDirectory(helperDirectory);
    const helper = path.join(helperDirectory, 'update-helper.mjs');
    const stat = await lstat(helper);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('UNSAFE_RECOVERY_HELPER');
    const rescue = path.join(local, 'updater-runtime', process.platform === 'win32' ? 'node.exe' : 'node');
    await safeDirectory(path.dirname(rescue));
    const nodeStat = await lstat(rescue);
    if (!nodeStat.isFile() || nodeStat.isSymbolicLink()) throw new Error('UNSAFE_RECOVERY_RUNTIME');
    await waitChild(rescue, [helper, root, marker.jobId, '--recover'], {cwd: root, stdio: 'inherit', windowsHide: true});
  }
  // Do not keep the rescue executable locked for the lifetime of the application on Windows.
  const rescuePath = path.join(local, 'updater-runtime', process.platform === 'win32' ? 'node.exe' : 'node');
  if (path.resolve(process.execPath).toLowerCase() === path.resolve(rescuePath).toLowerCase()) {
    const runtime = path.join(root, 'runtime', process.platform === 'win32' ? 'node.exe' : 'bin/node');
    await new Promise((resolve, reject) => {
      const child = spawn(runtime, [path.join(root, 'bootstrap.mjs')], {cwd: root, detached: true, stdio: 'inherit', windowsHide: true});
      child.once('error', reject); child.once('spawn', () => { child.unref(); resolve(); });
    });
    return;
  }
  const installationFile = path.join(local, 'installation.json');
  if (!await optionalStat(installationFile)) {
    // Never silently adopt a developer checkout, even if it has release-like files.
    if (await optionalStat(path.join(root, '.git'))) throw new Error('UNSUPPORTED_INSTALLATION');
    const release = await safeJSON(path.join(root, 'release.json'));
    if (release.updaterProtocol !== 1 || release.stateCompatibility !== 1 ||
        !['linux-x64', 'win32-x64', 'darwin-arm64'].includes(release.platform) ||
        !/^[a-f0-9]{64}$/.test(release.serviceFingerprint ?? '')) throw new Error('UNSUPPORTED_INSTALLATION');
    await writeFile(installationFile, JSON.stringify({schema: 1, mode: 'portable', platform: release.platform, updaterProtocol: 1}) + '\n',
      {flag: 'wx', mode: 0o600});
  }
  const {inspectInstallation, recoverPendingUpdate} = await import(pathToFileURL(path.join(root, 'scripts', 'update-core.mjs')).href);
  // Downloads/staging interrupted before handoff have no recovery marker.
  // Reconcile their stale active lock before launching another instance.
  await recoverPendingUpdate(root);
  await inspectInstallation(root);
  const {runSupervisor} = await import(pathToFileURL(path.join(root, 'scripts', 'supervisor.mjs')).href);
  await runSupervisor({installRoot: root});
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runBootstrap().catch(error => { console.error(error.message); process.exitCode = 1; });
}
