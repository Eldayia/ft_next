import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';

export interface PodmanProbe {
  status: number | null;
  stdout: string;
  stderr: string;
  error?: Error;
}

export function assertLocalPodman(probe: PodmanProbe): void {
  if (probe.error || probe.status !== 0) {
    throw new Error(`Podman n’est pas opérationnel${probe.error ? ` (${probe.error.message})` : ''}.\n${probe.stderr || probe.stdout || ''}`);
  }
  const remote = probe.stdout.trim().toLowerCase();
  if (remote === 'true')
    throw new Error('Podman est configuré en mode distant. Ft_Next exige le moteur local et refuse de créer services ou secrets sur un hôte distant.');
  if (remote !== 'false')
    throw new Error(`Impossible de confirmer que Podman cible le moteur local (ServiceIsRemote=${JSON.stringify(probe.stdout.trim())}). Démarrage refusé par sécurité.`);
}

export async function afterLocalPodmanPreflight<T>(
  probe: () => PodmanProbe,
  beforeEffects: () => T | Promise<T>,
): Promise<T> {
  assertLocalPodman(probe());
  return await beforeEffects();
}

export function resolvePort(env: NodeJS.ProcessEnv): number {
  const port = Number(env.FT_NEXT_PORT || env.NEXT_PORT || 4318);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error('Port invalide (FT_NEXT_PORT / NEXT_PORT).');
  return port;
}

export async function assertPortFree(port: number): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const server = createServer();
    server.once('error', () => reject(new Error(
      `Le port ${port} est déjà utilisé. Arrête son service ou choisis un port avec FT_NEXT_PORT.`,
    )));
    server.listen(port, '127.0.0.1', () => server.close(error => error ? reject(error) : resolve()));
  });
}

export function openBrowserBestEffort(
  url: string,
  spawnProcess: typeof spawn = spawn,
  warn: (message: string) => void = message => console.warn(message),
): void {
  try {
    const opener = process.platform === 'win32'
      ? spawnProcess('rundll32.exe', ['url.dll,FileProtocolHandler', url], { stdio: 'ignore', detached: true, windowsHide: true })
      : spawnProcess('xdg-open', [url], { stdio: 'ignore', detached: true });
    opener.once('error', error => warn(`Ouverture automatique indisponible ; ouvre ${url} manuellement (${error.message}).`));
    opener.once('exit', (code, signal) => {
      if (code !== 0) warn(`Ouverture automatique indisponible ; ouvre ${url} manuellement (${signal ?? `code ${code ?? 'inconnu'}`}).`);
    });
    opener.unref();
  } catch (error) {
    warn(`Ouverture automatique indisponible ; ouvre ${url} manuellement (${String(error)}).`);
  }
}

export async function stopChild(child: ChildProcess, graceMs = 3000): Promise<void> {
  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
  try {
    if (!child.kill('SIGTERM')) return;
  } catch {
    return;
  }
  await new Promise<void>(resolve => {
    let settled = false;
    let forceTimeout: NodeJS.Timeout | undefined;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (forceTimeout) clearTimeout(forceTimeout);
      child.off('exit', done);
      child.off('error', done);
      resolve();
    };
    const timeout = setTimeout(() => {
      if (child.exitCode !== null || child.signalCode !== null) return done();
      try { child.kill('SIGKILL'); } catch { return done(); }
      forceTimeout = setTimeout(done, Math.max(graceMs, 1000));
    }, graceMs);
    child.once('exit', done);
    child.once('error', done);
  });
}
