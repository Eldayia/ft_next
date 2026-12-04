#!/usr/bin/env node
// Offline, fresh installs only. Updating/adopting an existing root belongs to
// the managed updater: this installer never moves a root or touches Podman data.
import { spawnSync } from 'node:child_process';
import { constants } from 'node:fs';
import {
  chmod, copyFile, link, lstat, mkdir, mkdtemp, open, readFile, readdir, readlink, realpath,
  rename, rm, rmdir, stat, symlink, unlink,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const directories = new Set([
  'src', 'content', 'public', 'dist', 'node_modules', 'runtime', 'scripts',
  'docs', 'THIRD-PARTY-LICENSES',
]);
const files = new Set([
  'release.json', 'package.json', 'package-lock.json', 'index.html', 'vite.config.ts',
  'launch.sh', 'launch-desktop.sh', 'launch.cmd', 'launch-desktop.cmd', 'bootstrap.mjs', 'install.sh', 'Install-Ft_Next.ps1', 'Install-Ft_Next.cmd',
  'README.md', 'PROJECT_STATUS.md', 'LICENSE', 'NODE-LICENSE', 'THIRD-PARTY-LICENSES.json',
]);
const platforms = new Set(['linux-x64', 'win32-x64', 'darwin-arm64']);
// Linux and macOS payloads share the POSIX layout (runtime/bin/node, launch.sh).
const posix = platform => platform !== 'win32-x64';
const forbidden = name => /^(?:\.local|\.git|\.gitmodules|\.gitignore|\.gitattributes|\.github|\.npmrc|\.env(?:\..*)?)$/i.test(name);
const absent = error => error?.code === 'ENOENT';

async function exists(file) {
  try { return await lstat(file); } catch (error) { if (absent(error)) return null; throw error; }
}

function contains(parent, child) {
  const relative = path.relative(parent, child);
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

// realpath also resolves links in existing ancestors of a not-yet-created target.
async function canonical(file) {
  const absolute = path.resolve(file);
  try { return await realpath(absolute); } catch (error) {
    if (!absent(error)) throw error;
    const parent = path.dirname(absolute);
    if (parent === absolute) throw error;
    return path.join(await canonical(parent), path.basename(absolute));
  }
}

// The start and its ancestors strictly below home are checked: a home managed
// itself as a Git repository (dotfiles) must not block ~/.local/share, yet
// --source $HOME stays refused. Walked paths are canonical ($HOME may be a link).
// A degenerate boundary ($HOME='' resolving to the cwd, or the filesystem root)
// would silently neutralize the guard: it is ignored, walking up to the root.
async function refuseCheckout(directory, home = os.homedir()) {
  let limit = home ? await canonical(home) : undefined;
  if (!limit || path.parse(limit).root === limit) limit = undefined;
  const start = await canonical(directory);
  for (let current = start; ; current = path.dirname(current)) {
    // The start itself is always probed; only its strict ancestors at or above
    // home are skipped.
    if ((current === start || current !== limit) && await exists(path.join(current, '.git')))
      throw new Error(`Checkout Git refusé : ${current}. Utiliser le payload officiel préconstruit, pas les sources.`);
    if (current === limit || path.dirname(current) === current) return;
  }
}

export function defaultInstallTarget(platform, env = process.env, home = os.homedir()) {
  if (platform === 'linux-x64') return path.join(home, '.local', 'share', 'ft_next');
  if (platform === 'darwin-arm64') return path.join(home, 'Library', 'Application Support', 'Ft_Next');
  if (platform === 'win32-x64' && env.LOCALAPPDATA)
    return path.join(env.LOCALAPPDATA, 'Ft_Next');
  throw new Error('Plateforme non prise en charge ou LOCALAPPDATA absent.');
}

function isManaged(relative) {
  const parts = relative.split(path.sep);
  return !parts.some(forbidden) &&
    (directories.has(parts[0]) || (parts.length === 1 && files.has(parts[0])));
}

async function validatePayload(source, platform, home) {
  await refuseCheckout(source, home);
  let release;
  try { release = JSON.parse(await readFile(path.join(source, 'release.json'), 'utf8')); } catch {
    throw new Error('Payload préconstruit incomplet : release.json absent ou invalide.');
  }
  if (release.name !== 'Ft_Next' || release.platform !== platform)
    throw new Error(`Payload Ft_Next incompatible : plateforme attendue ${platform}.`);
  const required = [
    posix(platform) ? 'runtime/bin/node' : 'runtime/node.exe',
    posix(platform) ? 'launch.sh' : 'launch.cmd',
    posix(platform) ? 'launch-desktop.sh' : 'launch-desktop.cmd',
    'bootstrap.mjs', 'scripts/supervisor.mjs', 'scripts/update-core.mjs',
    'scripts/install-managed.mjs', 'package.json', 'dist/index.html',
    'src/server/index.ts', 'node_modules/tsx/dist/loader.mjs',
  ];
  for (const name of required) {
    const file = path.join(source, name);
    const info = await exists(file);
    if (!info?.isFile()) throw new Error(`Payload préconstruit incomplet : ${name} absent ou non régulier.`);
  }
}

async function copyPayload(source, stage, copy = copyFile) {
  async function visit(relative) {
    if (!isManaged(relative)) return;
    const input = path.join(source, relative);
    const output = path.join(stage, relative);
    const info = await lstat(input);
    if (info.isSymbolicLink()) {
      const resolved = await realpath(input);
      const linkedRelative = path.relative(source, resolved);
      if (!contains(source, resolved) || !isManaged(linkedRelative))
        throw new Error(`Lien symbolique hors payload ou vers des secrets refusé : ${relative}`);
      // npm's .bin links are files; directory links could expose unfiltered data.
      if (!(await stat(resolved)).isFile())
        throw new Error(`Lien symbolique de répertoire refusé : ${relative}`);
      await symlink(path.relative(path.dirname(output), path.join(stage, linkedRelative)), output, 'file');
    } else if (info.isDirectory()) {
      await mkdir(output, { mode: info.mode & 0o777 });
      for (const item of await readdir(input)) await visit(path.join(relative, item));
    } else if (info.isFile()) {
      await copy(input, output, constants.COPYFILE_EXCL);
      await chmod(output, info.mode & 0o777);
    } else {
      throw new Error(`Type de fichier non pris en charge : ${relative}`);
    }
  }
  for (const item of await readdir(source)) await visit(item);
}

async function writeInstallation(stage, platform) {
  const directory = path.join(stage, '.local');
  await mkdir(directory, { mode: 0o700 });
  const temporary = path.join(directory, 'installation.json.tmp');
  const handle = await open(temporary, 'wx', 0o600);
  try {
    await handle.writeFile(JSON.stringify({ schema: 1, mode: 'installed', platform, updaterProtocol: 1 }, null, 2) + '\n');
    await handle.chmod(0o600);
    await handle.sync();
  } finally { await handle.close(); }
  await rename(temporary, path.join(directory, 'installation.json'));
}

// First escape the Exec argument, then the Desktop Entry string layer.
const desktopString = value => value.replaceAll('\\', '\\\\').replaceAll('\n', '\\n').replaceAll('\r', '\\r').replaceAll('\t', '\\t');
const desktopArgument = value => desktopString(`"${value.replace(/[\\`"$]/g, '\\$&').replaceAll('%', '%%')}"`);

export function linuxDesktopEntry(target) {
  return [
    '[Desktop Entry]', 'Type=Application', 'Version=1.0', 'Name=Ft_Next',
    'Comment=Entraînement C adaptatif local',
    `Exec=${desktopArgument(path.join(target, 'launch-desktop.sh'))}`,
    `Path=${desktopString(target)}`,
    `Icon=${desktopString(path.join(target, 'public', 'ft_next.svg'))}`,
    'Terminal=false', 'Categories=Development;Education;', 'StartupNotify=false',
    'Actions=stop;', '',
    '[Desktop Action stop]', 'Name=Quitter Ft_Next',
    `Exec=${desktopArgument(path.join(target, 'runtime', 'bin', 'node'))} ${desktopArgument(path.join(target, 'scripts', 'supervisor.mjs'))} --stop`,
    '',
  ].join('\n');
}

// Minimal, unsigned application bundle created locally (never quarantined): it
// only hands over to the stable launch-desktop.sh of the installation.
const shellQuote = value => `'${value.replaceAll("'", "'\\''")}'`;
const xml = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
export function macosAppBundle(target, version = '0') {
  return {
    executable: ['#!/bin/sh', `exec /bin/sh ${shellQuote(path.posix.join(target, 'launch-desktop.sh'))}`, ''].join('\n'),
    infoPlist: [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
      '<plist version="1.0">', '<dict>',
      '  <key>CFBundleDevelopmentRegion</key><string>fr</string>',
      '  <key>CFBundleExecutable</key><string>Ft_Next</string>',
      '  <key>CFBundleIdentifier</key><string>com.ft_next.training</string>',
      '  <key>CFBundleName</key><string>Ft_Next</string>',
      '  <key>CFBundleDisplayName</key><string>Ft_Next</string>',
      '  <key>CFBundlePackageType</key><string>APPL</string>',
      `  <key>CFBundleShortVersionString</key><string>${xml(String(version))}</string>`,
      '  <key>LSMinimumSystemVersion</key><string>12.0</string>',
      '  <key>LSUIElement</key><true/>',
      '</dict>', '</plist>', '',
    ].join('\n'),
  };
}

export function windowsShortcutScript(target, folders) {
  const quote = text => `'${text.replaceAll("'", "''")}'`;
  return [
    "$ErrorActionPreference = 'Stop'",
    `$root = ${quote(target)}`,
    "$shell = New-Object -ComObject WScript.Shell",
    folders
      ? `$folders = @(${folders.map(quote).join(', ')})`
      : "$folders = @([Environment]::GetFolderPath('DesktopDirectory'), [Environment]::GetFolderPath('Programs'))",
    "foreach ($folder in $folders) {",
    "  if (-not $folder) { throw 'Dossier de raccourcis utilisateur indisponible.' }",
    "  $file = Join-Path $folder 'Ft_Next.lnk'",
    "  $null = [IO.Directory]::CreateDirectory($folder)",
    "  $temporary = Join-Path $folder ('.Ft_Next-' + [Guid]::NewGuid().ToString('N') + '.lnk')",
    "  try {",
    "    $link = $shell.CreateShortcut($temporary)",
    "    $link.TargetPath = Join-Path $root 'launch-desktop.cmd'",
    "    $link.WorkingDirectory = $root",
    "    $link.WindowStyle = 7",
    "    $link.Description = 'Ft_Next'",
    "    $icon = Join-Path $root 'public\\ft_next.ico'",
    "    if (Test-Path -LiteralPath $icon) { $link.IconLocation = $icon }",
    "    $link.Save()",
    // The two-argument .NET overload fails if the destination exists, including
    // a file that appeared after Save(). Never publish directly via COM Save().
    "    [IO.File]::Move($temporary, $file)",
    "  } catch [IO.IOException] {",
    "    if ([IO.File]::Exists($file) -or [IO.Directory]::Exists($file)) {",
    "      Write-Output ('Raccourci existant conserve : ' + $file)",
    "    } else { throw }",
    "  } finally {",
    "    [IO.File]::Delete($temporary)",
    "  }",
    "}",
  ].join('\r\n');
}

async function createShortcuts(target, platform, options) {
  const warnings = [];
  const env = options.env ?? process.env;
  const home = options.home ?? os.homedir();
  if (platform === 'linux-x64') {
    let desktop = options.desktopDirectory;
    if (!desktop) {
      const query = spawnSync('xdg-user-dir', ['DESKTOP'], { encoding: 'utf8', timeout: 3000, env });
      desktop = query.status === 0 ? query.stdout.trim() : path.join(home, 'Desktop');
    }
    if (!path.isAbsolute(desktop)) desktop = path.join(home, 'Desktop');
    const dataHome = env.XDG_DATA_HOME && path.isAbsolute(env.XDG_DATA_HOME)
      ? env.XDG_DATA_HOME : path.join(home, '.local', 'share');
    const destinations = new Set([
      path.join(dataHome, 'applications', 'com.ft_next.training.desktop'),
      path.join(desktop, 'com.ft_next.training.desktop'),
    ]);
    for (const destination of destinations) {
      try {
        await mkdir(path.dirname(destination), { recursive: true });
        // Never overwrite a user's existing shortcut (including legacy ones).
        const handle = await open(destination, 'wx', 0o755);
        try { await handle.writeFile(linuxDesktopEntry(target)); } finally { await handle.close(); }
        await chmod(destination, 0o755);
      } catch (error) {
        warnings.push(`Raccourci non créé (${destination}) : ${error.message}. Lancer ${path.join(target, 'launch-desktop.sh')}.`);
      }
    }
  } else if (platform === 'darwin-arm64') {
    const applications = options.applicationsDirectory ?? path.join(home, 'Applications');
    const destination = path.join(applications, 'Ft_Next.app');
    let temporary;
    try {
      // Never overwrite a user's existing application bundle.
      if (await exists(destination)) {
        warnings.push(`Application existante conservée : ${destination}. Lancer ${path.join(target, 'launch-desktop.sh')}.`);
        return warnings;
      }
      await mkdir(applications, { recursive: true });
      temporary = await mkdtemp(path.join(applications, '.Ft_Next-'));
      let version;
      try { version = JSON.parse(await readFile(path.join(target, 'release.json'), 'utf8')).version; } catch {}
      const bundle = macosAppBundle(target, version);
      await mkdir(path.join(temporary, 'Contents', 'MacOS'), { recursive: true });
      const plist = await open(path.join(temporary, 'Contents', 'Info.plist'), 'wx', 0o644);
      try { await plist.writeFile(bundle.infoPlist); } finally { await plist.close(); }
      const executable = await open(path.join(temporary, 'Contents', 'MacOS', 'Ft_Next'), 'wx', 0o755);
      try { await executable.writeFile(bundle.executable); } finally { await executable.close(); }
      await chmod(path.join(temporary, 'Contents', 'MacOS', 'Ft_Next'), 0o755);
      await chmod(temporary, 0o755);
      if (await exists(destination)) throw new Error('application apparue pendant la création');
      await rename(temporary, destination);
      temporary = undefined;
    } catch (error) {
      warnings.push(`Application non créée (${destination}) : ${error.message}. Lancer ${path.join(target, 'launch-desktop.sh')}.`);
    } finally {
      if (temporary) await rm(temporary, { recursive: true, force: true });
    }
  } else {
    if (process.platform !== 'win32') return ['Raccourcis Windows non créés : un hôte Windows natif est requis.'];
    // EncodedCommand avoids cmd.exe interpolation and preserves Unicode/quotes.
    const script = windowsShortcutScript(target);
    const executable = path.join(env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const result = spawnSync(executable, [
      '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64'),
    ], { encoding: 'utf8', timeout: 60000, env, windowsHide: true });
    if (result.status !== 0)
      warnings.push(`Raccourcis Windows non créés : ${result.error?.message || result.stderr || 'PowerShell indisponible'}. Lancer ${path.join(target, 'launch-desktop.cmd')}.`);
    else if (result.stdout.trim()) warnings.push(result.stdout.trim());
  }
  return warnings;
}

export function prerequisiteMessages(platform) {
  const messages = [];
  const podman = spawnSync('podman', ['--version'], { encoding: 'utf8', timeout: 5000, windowsHide: true });
  if (podman.status !== 0) {
    messages.push('Podman absent ou inaccessible. Installer/configurer Podman avec votre administrateur avant le premier lancement ; aucune installation système automatique.');
  } else {
    messages.push('Podman détecté. Le lanceur vérifiera son moteur et sa configuration avant de démarrer les services.');
  }
  if (platform === 'darwin-arm64') {
    messages.push('macOS : Podman fonctionne dans une machine virtuelle locale (podman machine). La créer une fois avec « podman machine init » ; une machine arrêtée est démarrée au lancement, mais aucune machine ne sera créée, renommée ou réparée par cet installateur.');
  } else if (platform === 'win32-x64') {
    const wsl = spawnSync('wsl.exe', ['--status'], { timeout: 5000, windowsHide: true });
    if (wsl.status !== 0)
      messages.push('WSL2 absent ou non prêt. Configurer WSL2 et une machine Podman autorisée avant le lancement ; aucune machine ne sera créée, renommée ou réparée par cet installateur.');
  } else {
    messages.push('Linux : Podman doit fonctionner en mode local/rootless (subuid/subgid et espaces de noms utilisateur).');
  }
  messages.push('Le premier démarrage des services peut nécessiter Internet pour les images. Les fichiers de l’application s’installent entièrement hors ligne.');
  return messages;
}

/**
 * Fresh installation with private staging and an exclusively-created final root.
 * copyFile/beforeCommitEntry are injectable test hooks, never CLI options.
 */
export async function installManaged(options) {
  const { platform = `${process.platform}-${process.arch}` } = options;
  if (!platforms.has(platform)) throw new Error('Installation disponible uniquement sur Linux x64, Windows x64 et macOS Apple Silicon.');
  const source = await realpath(path.resolve(options.source));
  if (!(await stat(source)).isDirectory()) throw new Error('Le payload source doit être un répertoire.');
  const requestedTarget = path.resolve(options.target ?? defaultInstallTarget(platform, options.env, options.home));
  const target = await canonical(requestedTarget);
  if (contains(source, target) || contains(target, source))
    throw new Error('Source et cible identiques ou recouvrantes : installation refusée (y compris liens symboliques).');
  await refuseCheckout(path.dirname(target), options.home ?? os.homedir());
  if (await exists(requestedTarget))
    throw new Error(
      `Cible existante refusée : ${requestedTarget}. Ne pas déplacer cette racine ni supprimer .local ou les volumes Podman. ` +
      'Une application active ne peut pas être écrasée. Pour une ancienne installation : arrêter l’application, ' +
      'effectuer une sauvegarde applicative et une copie de sécurité du code, puis utiliser une procédure d’adoption ' +
      'en place compatible avec le verrou de l’updater (non fournie par cet installateur). ' +
      'Pour une installation déjà gérée : utiliser sa mise à jour intégrée. Aucun fichier existant n’a été modifié.',
    );
  await validatePayload(source, platform, options.home ?? os.homedir());
  await mkdir(path.dirname(target), { recursive: true });
  // Serialize fresh installers without borrowing the application's runtime lock.
  const lockPath = path.join(path.dirname(target), `.${path.basename(target)}.ft-next-install.lock`);
  let lock;
  try { lock = await open(lockPath, 'wx', 0o600); } catch (error) {
    if (error.code === 'EEXIST')
      throw new Error(`Installation concurrente ou verrou résiduel : ${lockPath}. Vérifier qu’aucun installateur n’est actif avant intervention manuelle.`);
    throw error;
  }
  let stage;
  const owned = [];
  async function remember(file, directory, identity = undefined) {
    owned.push({ file, directory, identity: identity ?? await lstat(file) });
  }
  async function publish(relative) {
    const input = path.join(stage, relative);
    const output = path.join(target, relative);
    const info = await lstat(input);
    await options.beforeCommitEntry?.(relative, output);
    if (info.isDirectory()) {
      await mkdir(output, { mode: info.mode & 0o777 });
      await remember(output, true);
      for (const item of await readdir(input)) await publish(path.join(relative, item));
    } else if (info.isSymbolicLink()) {
      await symlink(await readlink(input), output, 'file');
      await remember(output, false);
    } else {
      // Staging is on the same filesystem. Hard-link publication is atomic and
      // no-replace on both platforms; retain staging intact as rollback backup.
      await link(input, output);
      await remember(output, false, info);
    }
  }
  try {
    stage = await mkdtemp(path.join(path.dirname(target), '.ft-next-install-'));
    await copyPayload(source, stage, options.copyFile);
    if (posix(platform)) {
      await chmod(path.join(stage, 'launch.sh'), 0o755);
      await chmod(path.join(stage, 'launch-desktop.sh'), 0o755);
      if (await exists(path.join(stage, 'install.sh'))) await chmod(path.join(stage, 'install.sh'), 0o755);
    }
    await writeInstallation(stage, platform);
    // Every directory/file publication is exclusive, not an exists+rename pair.
    await mkdir(target, { mode: 0o700 });
    await remember(target, true);
    const entries = (await readdir(stage)).sort((a, b) => (a === '.local' ? 1 : b === '.local' ? -1 : a.localeCompare(b)));
    for (const item of entries) {
      await publish(item);
    }
  } catch (error) {
    const rollbackErrors = [];
    for (const entry of owned.reverse()) {
      try {
        const current = await exists(entry.file);
        if (!current) continue;
        if (current.dev !== entry.identity.dev || current.ino !== entry.identity.ino)
          throw new Error(`Entrée remplacée par un tiers, conservée : ${entry.file}`);
        // rmdir only removes an empty owned directory; never recursively delete
        // unknown entries introduced concurrently anywhere under the new root.
        if (entry.directory) await rmdir(entry.file);
        else await unlink(entry.file);
      } catch (rollback) {
        rollbackErrors.push(rollback.message);
      }
    }
    if (rollbackErrors.length) {
      // Preserve staging as a recovery backup; do not delete uncertain contents.
      const recovery = stage;
      stage = undefined;
      throw new Error(`${error.message}\nRollback incomplet, sauvegarde conservée : ${recovery}\n${rollbackErrors.join('\n')}`, { cause: error });
    }
    throw error;
  } finally {
    try { if (stage) await rm(stage, { recursive: true, force: true }); } finally {
      await lock.close();
      await rm(lockPath, { force: true });
    }
  }
  const warnings = options.shortcuts === false ? [] : await createShortcuts(target, platform, options);
  return { target, warnings };
}

async function main(args) {
  const options = { source: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..') };
  let logFile;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === '--help') {
      console.log('Ft_Next : installation neuve, hors ligne, sans npm ni build.\nUsage : install.sh [--target CHEMIN_STABLE] [--no-shortcuts] [--log-file JOURNAL_EXCLUSIF_HORS_CIBLE]\nUne cible existante est toujours refusée ; utiliser sa mise à jour intégrée.');
      return;
    }
    if (arg === '--no-shortcuts') options.shortcuts = false;
    else if (arg === '--source' || arg === '--target' || arg === '--log-file') {
      if (!args[index + 1] || args[index + 1].startsWith('--')) throw new Error(`Valeur manquante : ${arg}`);
      const value = args[++index];
      if (arg === '--log-file') logFile = value;
      else options[arg.slice(2)] = value;
    } else throw new Error(`Argument inconnu : ${arg}`);
  }
  const platform = `${process.platform}-${process.arch}`;
  if (!platforms.has(platform)) throw new Error('Hôte requis : Linux x64, Windows x64 ou macOS Apple Silicon natif.');
  let log;
  if (logFile) {
    const destination = await canonical(logFile);
    const source = await canonical(options.source);
    const target = await canonical(options.target ?? defaultInstallTarget(platform));
    if (contains(source, destination) || contains(target, destination))
      throw new Error('Le journal doit être placé hors du payload et de la racine cible.');
    await mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
    // A dedicated, exclusive file; never append to/overwrite an existing log.
    log = await open(destination, 'wx', 0o600);
  }
  async function report(message, warning = false) {
    if (warning) console.warn(message);
    else console.log(message);
    // Only installer diagnostics/paths; never dump file contents or environment.
    if (log) { await log.writeFile(message + '\n'); await log.sync(); }
  }
  try {
    const result = await installManaged({ ...options, platform });
    await report(`Ft_Next installé : ${result.target}\nMises à jour : même lanceur supervisé que le portable ; aucun ancien lanceur source.`);
    for (const warning of result.warnings) await report(warning, true);
    for (const message of prerequisiteMessages(platform)) await report(message);
    await report(`Lancement manuel : ${path.join(result.target, posix(platform) ? 'launch.sh' : 'launch.cmd')} (s'exécute en arrière-plan ; bouton « Quitter Ft_Next » dans l'interface, ou scripts/supervisor.mjs --stop)`);
    await report('Ne pas déplacer cette racine après le premier lancement. .local et les volumes persistants doivent être conservés.');
  } catch (error) {
    if (log) {
      try {
        await log.writeFile(`Installation Ft_Next refusée/échouée : ${error.message}\n`);
        await log.sync();
      } catch (logError) {
        console.error(`Journal indisponible (${logFile}) : ${logError.message}`);
      }
    }
    throw error;
  } finally {
    if (log) await log.close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(error => {
    console.error(`Installation Ft_Next refusée/échouée : ${error.message}`);
    process.exitCode = 1;
  });
}
