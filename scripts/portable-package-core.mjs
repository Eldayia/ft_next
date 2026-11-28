import { chmod, copyFile, cp, mkdir } from 'node:fs/promises';
import path from 'node:path';

export function assertPackagingTarget(platform, arch) {
  if (platform !== 'linux' || arch !== 'x64')
    throw new Error(`Packaging portable indisponible sur ${platform}/${arch} ; cible requise : linux/x64.`);
}

export function makeReleaseManifest(version, nodeVersion, nodeArchiveSha256) {
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) throw new Error('Version Ft_Next invalide.');
  if (!/^v\d+\.\d+\.\d+$/.test(nodeVersion)) throw new Error('Version Node invalide.');
  if (!/^[a-f0-9]{64}$/.test(nodeArchiveSha256)) throw new Error('SHA256 Node invalide.');
  return {
    name: 'Ft_Next', version, platform: 'linux-x64', node: nodeVersion,
    nodeArchiveSha256,
  };
}

export async function stageApplication(repo, stage) {
  await mkdir(stage, { recursive: true });
  for (const name of ['src', 'content', 'public', 'dist'])
    await cp(path.join(repo, name), path.join(stage, name), { recursive: true });
  await mkdir(path.join(stage, 'scripts'), { recursive: true });
  for (const name of ['services.ts', 'path-identity.ts', 'Containerfile.runner', 'seccomp-runner.json', 'launch-portable.ts', 'portable-launcher-core.ts'])
    await copyFile(path.join(repo, 'scripts', name), path.join(stage, 'scripts', name));
  for (const name of ['package.json', 'package-lock.json', 'vite.config.ts', 'index.html'])
    await copyFile(path.join(repo, name), path.join(stage, name));
  await copyFile(path.join(repo, 'launch.sh'), path.join(stage, 'launch.sh'));
  await chmod(path.join(stage, 'launch.sh'), 0o755);
}
