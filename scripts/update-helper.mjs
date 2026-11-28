import {appendFile, readFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {acquireHelperLock, applyStagedUpdate, assertJobId, atomicJSON, readUpdateJob, recoverPendingUpdate, updatePaths} from './update-core.mjs';

export async function waitForSupervisorExit(pid, {timeoutMs = 30_000, pollMs = 50} = {}) {
  if (!Number.isSafeInteger(pid) || pid <= 0 || pid > 0x7fffffff || pid === process.pid)
    throw new Error('INVALID_SUPERVISOR_PID');
  if (!Number.isFinite(timeoutMs) || timeoutMs < 1 || timeoutMs > 30_000 ||
      !Number.isFinite(pollMs) || pollMs < 1 || pollMs > 1000) throw new Error('INVALID_EXIT_WAIT');
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try { process.kill(pid, 0); }
    catch (error) {
      if (error.code === 'ESRCH') return;
      // EPERM/unknown liveness is not proof of exit. Reused PIDs also remain
      // alive: time out rather than killing, identifying or trusting a stranger.
    }
    if (Date.now() >= deadline) throw new Error('SUPERVISOR_EXIT_TIMEOUT');
    await delay(Math.min(pollMs, Math.max(1, deadline - Date.now())));
  }
}
export async function runUpdateHelper(installRoot, jobId, {recover = false, parentExitTimeoutMs = 30_000} = {}) {
  const trustedParentPid = process.ppid;
  assertJobId(jobId);
  const p = updatePaths(installRoot, jobId);
  const release = await acquireHelperLock(p.root);
  try {
    if (recover) return await recoverPendingUpdate(p.root);
    if (!process.send || !process.connected) throw new Error('HELPER_PRIVATE_CHANNEL_REQUIRED');
    let allowed = false, aborted = false, invalidParent = false;
    const disconnected = new Promise(resolve => {
      process.on('message', message => {
        if (message?.type === 'helper-apply') {
          const pid = message.supervisorPid;
          if (!Number.isSafeInteger(pid) || pid <= 0 || pid > 0x7fffffff || pid !== trustedParentPid)
            invalidParent = true;
          else allowed = true;
        }
        if (message?.type === 'helper-abort') { aborted = true; process.disconnect(); }
      });
      process.once('disconnect', resolve);
    });
    process.send({type: 'helper-ready'});
    await disconnected;
    if (aborted) return;
    try {
      if (invalidParent) throw new Error('INVALID_SUPERVISOR_PID');
      if (!allowed) return;
      await waitForSupervisorExit(trustedParentPid, {timeoutMs: parentExitTimeoutMs});
    } catch (error) {
      // Keep phase/recovery marker: no managed file has been moved, and the
      // parent may still own the executable. Never auto-rollback or restart it.
      await readUpdateJob(p.root, jobId); // validates bounded journal/schema
      const journal = JSON.parse(await readFile(p.journal, 'utf8'));
      if (journal.phase === 'draining')
        await atomicJSON(p.journal, {...journal, errorCode: error.message === 'INVALID_SUPERVISOR_PID'
          ? 'INVALID_SUPERVISOR_PID' : 'SUPERVISOR_EXIT_TIMEOUT'});
      throw error;
    }
    try { return await applyStagedUpdate({installRoot: p.root, jobId}); }
    catch (error) {
      await appendFile(path.join(p.local, 'update-helper.log'), `${new Date().toISOString()} UPDATE_FAILED ${error.message}\n`, {mode: 0o600});
      // applyStagedUpdate restores files before rejecting. Restart the old version only after confirmed rollback.
      let job = JSON.parse(await readFile(p.journal, 'utf8'));
      if (job.phase === 'draining') {
        await recoverPendingUpdate(p.root);
        job = JSON.parse(await readFile(p.journal, 'utf8'));
      }
      if (job.phase === 'rolled-back') {
        // A rollback restart is normal startup, not the checking-mode new-version startup.
        const {spawn} = await import('node:child_process');
        const env = {...process.env, FT_NEXT_NO_BROWSER: '1'};
        delete env.FT_NEXT_UPDATE_JOB_ID; delete env.FT_NEXT_EXPECTED_INSTANCE;
        const child = spawn(path.join(p.root, 'runtime', process.platform === 'win32' ? 'node.exe' : 'bin/node'),
          [path.join(p.root, 'scripts', 'supervisor.mjs')], {cwd: p.root, env, detached: true, stdio: 'ignore', windowsHide: true});
        child.on('error', () => {}); child.unref();
      }
      throw error;
    }
  } finally { await release(); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runUpdateHelper(process.argv[2], process.argv[3], {recover: process.argv[4] === '--recover'})
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}
