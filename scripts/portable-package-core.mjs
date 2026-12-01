import { createHash } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import { access, chmod, copyFile, cp, lstat, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { COMPILED_RUNTIME_FILES } from './update-bundle.mjs';

export const PORTABLE_PLATFORMS = Object.freeze(['linux-x64', 'win32-x64', 'darwin-arm64']);
export function assertPackagingTarget(platform, arch) {
  if (!PORTABLE_PLATFORMS.includes(`${platform}-${arch}`))
    throw new Error(`Packaging portable indisponible sur ${platform}/${arch} ; cibles requises : linux/x64, win32/x64 ou darwin/arm64.`);
}
// Linux and macOS share the POSIX layout: runtime/bin/node, launch.sh, tar.gz.
export const posixPlatform = platform => platform !== 'win32-x64';
export const portableExtension = platform => posixPlatform(platform) ? 'tar.gz' : 'zip';

export function makeReleaseManifest(version, nodeVersion, nodeArchiveSha256, platform = 'linux-x64') {
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) throw new Error('Version Ft_Next invalide.');
  if (!/^v\d+\.\d+\.\d+$/.test(nodeVersion)) throw new Error('Version Node invalide.');
  if (!/^[a-f0-9]{64}$/.test(nodeArchiveSha256)) throw new Error('SHA256 Node invalide.');
  if (!PORTABLE_PLATFORMS.includes(platform)) throw new Error('Plateforme portable invalide.');
  return {
    name: 'Ft_Next', version, platform, node: nodeVersion,
    nodeArchiveSha256,
  };
}

export async function stageApplication(repo, stage) {
  repo = path.resolve(repo);
  await assertSourceParents(repo, path.join(repo, 'package.json'));
  await mkdir(stage, { recursive: true });
  for (const name of ['src', 'content', 'public', 'dist']) {
    await assertSourceParents(repo, path.join(repo, name));
    await assertNoSymlinks(path.join(repo, name));
    await cp(path.join(repo, name), path.join(stage, name), { recursive: true });
  }
  await mkdir(path.join(stage, 'scripts'), { recursive: true });
  for (const name of ['services.ts', 'path-identity.ts', 'Containerfile.runner', 'seccomp-runner.json',
    // Plain-MJS runtime scripts beside the compiled server (dist/ is copied above).
    ...COMPILED_RUNTIME_FILES.filter(name => name.startsWith('scripts/')).map(name => path.basename(name))])
    await copyRegularFile(path.join(repo, 'scripts', name), path.join(stage, 'scripts', name), repo);
  for (const name of ['package.json', 'package-lock.json', 'vite.config.ts', 'index.html'])
    await copyRegularFile(path.join(repo, name), path.join(stage, name), repo);
  await copyRegularFile(path.join(repo, 'launch.sh'), path.join(stage, 'launch.sh'), repo);
  await chmod(path.join(stage, 'launch.sh'), 0o755);
  await copyRegularFile(path.join(repo, 'launch-desktop.sh'), path.join(stage, 'launch-desktop.sh'), repo);
  await chmod(path.join(stage, 'launch-desktop.sh'), 0o755);
  // Legacy minimal fixtures have no updater. Once any kernel file is present,
  // require the entire kernel; production packaging always checks it separately.
  const kernelPresent = await Promise.all(kernelFiles.map(async name => {
    try {
      await assertSourceParents(repo, path.join(repo, name));
      await lstat(path.join(repo, name));
      return true;
    } catch (error) { if (error.code !== 'ENOENT') throw error; return false; }
  }));
  if (kernelPresent.some(Boolean)) {
    for (const name of kernelFiles) {
      await mkdir(path.dirname(path.join(stage, name)), { recursive: true });
      await copyRegularFile(path.join(repo, name), path.join(stage, name), repo);
    }
  }
  for (const name of [
    'launch.cmd', 'launch-desktop.cmd', 'install.sh', 'Install-Ft_Next.ps1', 'Install-Ft_Next.cmd',
    'scripts/install-managed.mjs', 'scripts/windows-installer.iss',
    'scripts/update-core.d.mts', 'scripts/update-bundle.d.mts', 'scripts/update-helper.d.mts',
    'scripts/supervisor.d.mts', 'scripts/podman-target.d.mts',
    'README.md', 'PROJECT_STATUS.md', 'LICENSE', 'LICENSE.md', 'LICENSE.txt', 'NOTICE',
    'docs/INSTALLATION.md', 'docs/PORTABLE-LINUX.md', 'docs/PORTABLE-WINDOWS.md', 'docs/PORTABLE-MACOS.md', 'docs/RUNNER_SECURITY.md',
    'docs/RELEASES.md',
  ]) {
    try {
      await mkdir(path.dirname(path.join(stage, name)), { recursive: true });
      await copyRegularFile(path.join(repo, name), path.join(stage, name), repo);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  for (const name of ['install.sh']) {
    try { await chmod(path.join(stage, name), 0o755); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
}

const kernelFiles = [
  'bootstrap.mjs', 'scripts/update-bundle.mjs', 'scripts/update-core.mjs',
  'scripts/update-helper.mjs', 'scripts/supervisor.mjs', 'scripts/podman-target.mjs',
];

// Resolve only lexically: realpath() would hide precisely the ancestor links we
// must reject. Check existing parents from the filesystem root through the
// declared source root to the file, including links that point back inside it.
async function assertSourceParents(sourceRoot, source) {
  const root = path.resolve(sourceRoot);
  const file = path.resolve(source);
  const relative = path.relative(root, file);
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative))
    throw new Error(`Source hors racine de packaging : ${source}`);
  let current = path.parse(file).root;
  const parent = path.dirname(file);
  for (const segment of parent.slice(current.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, segment);
    const info = await lstat(current);
    if (info.isSymbolicLink()) throw new Error(`Lien interdit dans un ancêtre source : ${current}`);
    if (!info.isDirectory()) throw new Error(`Ancêtre source non répertoire : ${current}`);
  }
}

async function copyRegularFile(source, destination, sourceRoot) {
  await assertSourceParents(sourceRoot, source);
  if (!(await lstat(source)).isFile()) throw new Error(`Fichier régulier requis (liens interdits) : ${source}`);
  await copyFile(source, destination);
}

export async function assertNoSymlinks(root) {
  await assertSourceParents(root, root);
  async function visit(file) {
    const info = await lstat(file);
    if (info.isSymbolicLink()) throw new Error(`Lien interdit dans le paquet : ${file}`);
    if (info.isDirectory()) {
      for (const name of await readdir(file)) await visit(path.join(file, name));
    } else if (!info.isFile()) {
      throw new Error(`Entrée non régulière interdite dans le paquet : ${file}`);
    }
  }
  await visit(root);
}

export async function removeDependencyBins(stage) {
  async function visit(directory) {
    if (!(await lstat(directory)).isDirectory()) throw new Error(`Dossier de dépendances non régulier : ${directory}`);
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      if (entry.name === '.bin' && path.basename(directory) === 'node_modules') {
        await rm(full, { recursive: true, force: true });
      } else if (entry.isSymbolicLink()) {
        throw new Error(`Lien interdit dans les dépendances : ${full}`);
      } else if (entry.isDirectory()) {
        await visit(full);
      } else if (!entry.isFile()) {
        throw new Error(`Dépendance non régulière : ${full}`);
      }
    }
  }
  await visit(path.join(stage, 'node_modules'));
}

export async function assertCompleteStage(stage) {
  for (const name of [...kernelFiles, ...COMPILED_RUNTIME_FILES, 'launch.sh', 'launch-desktop.sh', 'launch.cmd', 'launch-desktop.cmd'])
    if (!(await lstat(path.join(stage, name))).isFile())
      throw new Error(`Paquet portable incomplet : ${name}`);
}

export async function hashFile(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

async function collectLicenses(directory, target, result = []) {
  for (const item of await readdir(directory, { withFileTypes: true })) {
    if (!item.isDirectory()) continue;
    const full = path.join(directory, item.name);
    if (item.name.startsWith('@') || item.name === 'node_modules') {
      await collectLicenses(full, target, result);
      continue;
    }
    let metadata;
    try { metadata = JSON.parse(await readFile(path.join(full, 'package.json'), 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (metadata) {
      const saved = [];
      for (const entry of await readdir(full, { withFileTypes: true })) {
        if (!entry.isFile() || !/^(license|copying|notice)(\.|$)/i.test(entry.name)) continue;
        const relative = path.relative(path.join(target, 'node_modules'), full).split(path.sep).join('__');
        const destination = path.join(target, 'THIRD-PARTY-LICENSES', relative, entry.name);
        await mkdir(path.dirname(destination), { recursive: true });
        await copyRegularFile(path.join(full, entry.name), destination, target);
        saved.push(path.relative(target, destination).split(path.sep).join('/'));
      }
      result.push({ name: metadata.name, version: metadata.version, license: metadata.license ?? null, licenseFiles: saved });
    }
    try { await collectLicenses(path.join(full, 'node_modules'), target, result); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  return result;
}

async function assertNoDevelopmentDependencies(stage) {
  const lock = JSON.parse(await readFile(path.join(stage, 'package-lock.json'), 'utf8'));
  if (!lock.packages || typeof lock.packages !== 'object')
    throw new Error('Lockfile npm avec table packages requis pour le packaging.');
  for (const [relative, metadata] of Object.entries(lock.packages)) {
    if (!relative) continue;
    if (!relative.startsWith('node_modules/') || /[\\:]/.test(relative) ||
        relative.split('/').some(part => !part || part === '.' || part === '..'))
      throw new Error(`Chemin npm invalide dans le lockfile : ${relative}`);
    if (metadata.dev !== true) continue;
    try { await lstat(path.join(stage, ...relative.split('/'))); }
    catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    throw new Error(`Dépendance de développement interdite dans le paquet : ${relative}`);
  }
}

export async function prepareReleaseStage({ stage, version, platform, nodeVersion, nodeArchiveSha256 }) {
  const manifest = makeReleaseManifest(version, nodeVersion, nodeArchiveSha256, platform);
  await assertCompleteStage(stage);
  await removeDependencyBins(stage);
  await assertNoSymlinks(stage);
  await assertNoDevelopmentDependencies(stage);
  const runtimeFiles = (await readdir(path.join(stage, 'runtime'))).sort();
  const expectedRuntime = posixPlatform(platform) ? ['LICENSE', 'bin'] : ['LICENSE', 'node.exe'];
  if (JSON.stringify(runtimeFiles) !== JSON.stringify(expectedRuntime) ||
      (posixPlatform(platform) && JSON.stringify(await readdir(path.join(stage, 'runtime', 'bin'))) !== '["node"]'))
    throw new Error('Runtime portable non minimal : seuls Node et LICENSE sont autorisés.');
  const licenses = await collectLicenses(path.join(stage, 'node_modules'), stage);
  await writeFile(path.join(stage, 'THIRD-PARTY-LICENSES.json'), JSON.stringify(licenses, null, 2) + '\n');
  await copyRegularFile(path.join(stage, 'runtime', 'LICENSE'), path.join(stage, 'NODE-LICENSE'), stage);
  const { serviceFingerprint } = await import('./update-core.mjs');
  const fingerprint = await serviceFingerprint(stage);
  await writeFile(path.join(stage, 'release.json'), JSON.stringify({
    ...manifest, updaterProtocol: 1, stateCompatibility: 1, serviceFingerprint: fingerprint,
  }, null, 2) + '\n');
  return fingerprint;
}

export async function emitReleaseArtifacts({
  stage, work, out, version, platform, nodeVersion, serviceFingerprint, portableFilename, buildPortable,
}) {
  // Validate all derived names before touching the output directory.
  makeReleaseManifest(version, nodeVersion, '0'.repeat(64), platform);
  const expectedPortable = `Ft_Next-v${version}-${platform}.${portableExtension(platform)}`;
  if (portableFilename !== expectedPortable) throw new Error('Nom d’archive portable invalide.');
  await assertCompleteStage(stage);
  await assertNoSymlinks(stage);
  const release = JSON.parse(await readFile(path.join(stage, 'release.json'), 'utf8'));
  const { serviceFingerprint: computeFingerprint } = await import('./update-core.mjs');
  if (!/^[a-f0-9]{64}$/.test(serviceFingerprint) ||
      release.version !== version || release.platform !== platform || release.node !== nodeVersion ||
      release.updaterProtocol !== 1 || release.stateCompatibility !== 1 ||
      release.serviceFingerprint !== serviceFingerprint || await computeFingerprint(stage) !== serviceFingerprint)
    throw new Error('Métadonnées de release incohérentes avec le staging.');
  const bundleFilename = `Ft_Next-v${version}-${platform}.update.gz`;
  const metadataFilename = `${platform}-metadata.json`;
  const { createUpdateBundle } = await import('./update-bundle.mjs');
  const bundle = await createUpdateBundle({
    sourceRoot: stage, destination: path.join(work, bundleFilename), version, platform,
  });
  const portablePath = path.join(work, portableFilename);
  await buildPortable(portablePath);
  const metadata = {
    schema: 1, version, platform, nodeVersion, serviceFingerprint,
    artifact: { platform, filename: bundleFilename, format: 'ftnext-gzip-v1',
      bytes: bundle.bytes, sha256: bundle.sha256, expandedBytes: bundle.expandedBytes, entries: bundle.entries, nodeVersion },
    portable: { filename: portableFilename, bytes: (await stat(portablePath)).size, sha256: await hashFile(portablePath) },
  };
  await writeFile(path.join(work, metadataFilename), JSON.stringify(metadata, null, 2) + '\n');
  const files = [portableFilename, bundleFilename, metadataFilename];
  const sums = await Promise.all(files.map(async name => `${await hashFile(path.join(work, name))}  ${name}\n`));
  await writeFile(path.join(work, 'SHA256SUMS'), sums.join(''));
  files.push('SHA256SUMS');
  await mkdir(out, { recursive: true });
  // Never purge out/, scan old assets, or overwrite an existing user file.
  for (const name of files) {
    try { await access(path.join(out, name)); }
    catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    throw new Error(`Sortie déjà présente, utiliser un dossier de release neuf : ${path.join(out, name)}`);
  }
  for (const name of files)
    await copyFile(path.join(work, name), path.join(out, name), constants.COPYFILE_EXCL);
  return metadata;
}
