import { spawn, spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import path from 'node:path';
import { afterLocalPodmanPreflight, assertPortFree, openBrowserBestEffort, resolvePort, stopChild } from './portable-launcher-core.js';

const root = path.resolve(import.meta.dirname, '..');
const run = (command: string, args: string[], timeout = 10000) => spawnSync(command, args, {
  cwd: root, encoding: 'utf8', timeout, stdio: ['ignore', 'pipe', 'pipe'],
});

async function main(): Promise<void> {
  const port = resolvePort(process.env);
  const node = process.execPath;
  const tsx = path.join(root, 'node_modules', 'tsx', 'dist', 'loader.mjs');
  const services = await afterLocalPodmanPreflight(
    () => run('podman', ['info', '--format', '{{.Host.ServiceIsRemote}}'], 8000),
    async () => {
      await assertPortFree(port);
      return run(node, ['--import', tsx, path.join(root, 'scripts', 'services.ts')], 180000);
    },
  );
  if (services.status !== 0)
    throw new Error(`Échec du démarrage des services Podman.\n${services.stderr || services.stdout || services.error?.message || 'Code de sortie inconnu'}`);
  if (services.stdout.trim()) console.log(services.stdout.trim());

  const server = spawn(node, ['--import', tsx, path.join(root, 'src', 'server', 'index.ts')], {
    cwd: root, env: { ...process.env, FT_NEXT_PORT: String(port) }, stdio: 'inherit',
  });
  let spawnError: Error | undefined;
  let resolveExit!: () => void;
  const exited = new Promise<void>(resolve => { resolveExit = resolve; });
  const onSignal = () => { void stopChild(server); };
  const onError = (error: Error) => {
    spawnError = error;
    console.error(`Impossible de démarrer le serveur : ${error.message}`);
    resolveExit();
  };
  const onExit = () => resolveExit();
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
  server.once('error', onError);
  server.once('exit', onExit);
  const base = `http://127.0.0.1:${port}`;
  try {
    let ready = false;
    for (let i = 0; i < 40; i++) {
      if (spawnError) throw new Error(`Impossible de démarrer le serveur : ${spawnError.message}`);
      if (server.exitCode !== null) throw new Error(`Le serveur s’est arrêté prématurément (code ${server.exitCode}).`);
      try {
        const response = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(1000) });
        if (response.ok) { ready = true; break; }
      } catch {}
      await delay(500);
    }
    if (!ready) throw new Error('Le serveur ne répond pas après 20 secondes.');
    console.log(`Ft_Next est prêt : ${base}\nLaisse cette fenêtre ouverte. Ctrl+C arrête le serveur (PostgreSQL et ses données sont conservés).`);
    openBrowserBestEffort(base);
    await exited;
  } finally {
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    server.off('error', onError);
    server.off('exit', onExit);
    await stopChild(server);
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
