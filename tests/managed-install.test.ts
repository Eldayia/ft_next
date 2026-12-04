import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';

// Keep the runtime-only installer independent of the TypeScript toolchain.
const moduleUrl = new URL('../scripts/install-managed.mjs', import.meta.url);
const { installManaged, defaultInstallTarget, linuxDesktopEntry, windowsShortcutScript, macosAppBundle } = await import(moduleUrl.href);
const repo = fileURLToPath(new URL('..', import.meta.url));

async function assertSameDirectory(actual: string, requested: string) {
  assert.equal(actual, await realpath(requested));
  const [resolved, original] = await Promise.all([
    stat(actual, { bigint: true }), stat(requested, { bigint: true }),
  ]);
  assert.ok(resolved.isDirectory() && original.isDirectory());
  assert.deepEqual([resolved.dev, resolved.ino], [original.dev, original.ino]);
}

async function assertNoApplicationHomeData(home: string) {
  const tree: Array<{ path: string; kind: string }> = [];
  let truncated = false;
  async function visit(file: string, relative: string, depth: number) {
    if (tree.length >= 64 || depth > 8) { truncated = true; return; }
    let info;
    try { info = await lstat(file); } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT' && relative === '.') return;
      throw error;
    }
    const kind = info.isSymbolicLink() ? 'link' : info.isDirectory() ? 'directory' : info.isFile() ? 'file' : 'other';
    tree.push({ path: relative, kind });
    if (kind === 'directory') {
      for (const name of (await readdir(file)).sort())
        await visit(path.join(file, name), relative === '.' ? name : `${relative}/${name}`, depth + 1);
    }
  }
  await visit(home, '.', 0);
  // Inno's GetShellFolder calls SHGetFolderPath/SHGetKnownFolderPath with the
  // CREATE flag even without shortcuts. Native CI also observed Explorer caches
  // and Start Menu desktop.ini files. Permit only these exact regular files.
  const shellLeaves = ['Desktop', 'Documents', 'Favorites', 'Saved Games', 'AppData/LocalLow', 'LocalLow'];
  const allowedDirectories = new Set<string>(['.']);
  const allowedFiles = new Set<string>();
  function allowDirectoryTree(leaf: string) {
    const parts = leaf.split('/');
    for (let count = 1; count <= parts.length; count++)
      allowedDirectories.add(parts.slice(0, count).join('/').toLowerCase());
  }
  for (const leaf of shellLeaves) allowDirectoryTree(leaf);
  for (const local of ['Local', 'AppData/Local']) {
    for (const leaf of ['Programs/Common', 'Microsoft/Windows/Fonts', 'Microsoft/Windows/Explorer', 'Microsoft/Windows/Caches'])
      allowDirectoryTree(`${local}/${leaf}`);
    for (const suffix of ['1280', '16', '1920', '256', '2560', '32', '48', '768', '96', 'custom_stream', 'exif', 'idx', 'sr', 'wide', 'wide_alternate'])
      allowedFiles.add(`${local}/Microsoft/Windows/Explorer/iconcache_${suffix}.db`.toLowerCase());
  }
  for (const roaming of ['Roaming', 'AppData/Roaming']) {
    for (const leaf of ['Start Menu/Programs/Startup', 'SendTo', 'Templates', 'Recent'])
      allowDirectoryTree(`${roaming}/Microsoft/Windows/${leaf}`);
    for (const leaf of ['Start Menu', 'Start Menu/Programs'])
      allowedFiles.add(`${roaming}/Microsoft/Windows/${leaf}/desktop.ini`.toLowerCase());
  }
  const diagnostic = `Arbre HOME synthétique (max. 64 entrées, profondeur 8, sans contenu) : ${JSON.stringify({ tree, truncated })}`;
  assert.equal(truncated, false, diagnostic);
  assert.deepEqual(tree.filter(entry => entry.kind === 'directory'
    ? !allowedDirectories.has(entry.path.toLowerCase())
    : entry.kind === 'file' ? !allowedFiles.has(entry.path.toLowerCase()) : true), [], diagnostic);
  return diagnostic;
}

async function fixture(t: TestContext, platform = 'linux-x64') {
  // Resolve the real scratch root: macOS exposes its per-user tmpdir under the
  // /var -> /private/var link, while the installer canonicalizes source and
  // target by realpath for overlap and identity checks.
  const parent = os.tmpdir();
  await mkdir(parent, { recursive: true });
  const temporary = await mkdtemp(path.join(await realpath(parent), 'ft next install é & '));
  t.after(() => rm(temporary, { recursive: true, force: true }));
  const source = path.join(temporary, 'payload source été');
  const target = path.join(temporary, 'installation neuve 漢字');
  const contents: Record<string, string> = {
    'release.json': JSON.stringify({ name: 'Ft_Next', platform, version: '1.2.3' }),
    'package.json': '{"name":"ft_next","type":"module"}',
    'src/server/index.ts': 'server',
    'dist/index.html': '<html>préconstruit</html>',
    'content/exercises.ts': 'content',
    'public/ft_next.svg': '<svg/>',
    'public/ft_next.ico': 'icon',
    'node_modules/tsx/dist/loader.mjs': '// prod',
    'scripts/install-managed.mjs': '// installer',
    'bootstrap.mjs': '// bootstrap',
    'scripts/supervisor.mjs': '// supervisor',
    'scripts/update-core.mjs': '// update core',
    'launch.sh': '#!/bin/sh\nexit 0\n',
    'launch-desktop.sh': '#!/bin/sh\nexit 0\n',
    'launch.cmd': '@echo off\r\n',
    'launch-desktop.cmd': '@echo off\r\n',
    'install.sh': '#!/bin/sh\n',
    'Install-Ft_Next.cmd': '@echo off\r\n',
    'Install-Ft_Next.ps1': '# installer',
    'PROJECT_STATUS.md': '# Project status fixture',
    'docs/RELEASES.md': '# Releases fixture',
    '.local/db.json': 'SOURCE SECRET MUST NOT COPY',
    '.local/installation.json': '{"schema":1,"mode":"portable"}',
    '.env': 'TOKEN=secret',
    '.npmrc': '//registry/:_authToken=secret',
    'src/.local/nested-secret': 'nested local',
    'src/.git/config': 'nested git',
    'src/.env.production': 'nested environment secret',
    'tests/private.ts': 'not in payload',
    'random-user-file.txt': 'not managed',
    [platform === 'win32-x64' ? 'runtime/node.exe' : 'runtime/bin/node']: 'runtime',
  };
  for (const [relative, value] of Object.entries(contents)) {
    const file = path.join(source, relative);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, value);
  }
  return { source, target, temporary };
}

test('installation neuve hors ligne : même payload, chemins espaces/Unicode, metadata privée atomique', async t => {
  for (const platform of ['linux-x64', 'win32-x64', 'darwin-arm64']) {
    const { source, target } = await fixture(t, platform);
    const result = await installManaged({ source, target, platform, shortcuts: false });
    await assertSameDirectory(result.target, target);
    assert.deepEqual(result.warnings, []);
    assert.equal(await readFile(path.join(target, 'dist/index.html'), 'utf8'), '<html>préconstruit</html>');
    for (const relative of ['bootstrap.mjs', 'scripts/supervisor.mjs', 'scripts/update-core.mjs', 'PROJECT_STATUS.md', 'docs/RELEASES.md'])
      assert.equal(await readFile(path.join(target, relative), 'utf8'), await readFile(path.join(source, relative), 'utf8'));
    assert.deepEqual(JSON.parse(await readFile(path.join(target, '.local/installation.json'), 'utf8')), {
      schema: 1, mode: 'installed', platform, updaterProtocol: 1,
    });
    assert.deepEqual(await readdir(path.join(target, '.local')), ['installation.json']);
    if (process.platform !== 'win32') {
      assert.equal((await stat(path.join(target, '.local'))).mode & 0o777, 0o700);
      assert.equal((await stat(path.join(target, '.local/installation.json'))).mode & 0o777, 0o600);
      if (platform === 'linux-x64')
        assert.equal((await stat(path.join(target, 'launch.sh'))).mode & 0o777, 0o755);
    }
    for (const relative of [
      '.local/db.json', '.env', '.npmrc', 'src/.local', 'src/.git', 'src/.env.production',
      'tests', 'random-user-file.txt',
    ]) await assert.rejects(lstat(path.join(target, relative)), { code: 'ENOENT' });
    assert.equal(await readFile(path.join(source, '.local/db.json'), 'utf8'), 'SOURCE SECRET MUST NOT COPY');
  }
});

test('racines historiques par défaut, indépendantes des noms de marque et de XDG_DATA_HOME', () => {
  const home = path.resolve('utilisateur été');
  assert.equal(defaultInstallTarget('linux-x64', { XDG_DATA_HOME: path.resolve('ailleurs') }, home),
    path.join(home, '.local/share/ft_next'));
  const appdata = path.resolve('Local AppData');
  assert.equal(defaultInstallTarget('win32-x64', { LOCALAPPDATA: appdata }, home),
    path.join(appdata, 'Ft_Next'));
  assert.throws(() => defaultInstallTarget('win32-x64', {}, home), /LOCALAPPDATA/);
  assert.throws(() => defaultInstallTarget('darwin-x64', {}, home), /Plateforme/);
  assert.equal(defaultInstallTarget('darwin-arm64', {}, home), path.join(home, 'Library', 'Application Support', 'Ft_Next'));
});

test('refuse source=cible et tout recouvrement, sans créer ni déplacer de fichiers', async t => {
  const { source, temporary } = await fixture(t);
  for (const target of [source, path.join(source, 'enfant'), temporary]) {
    await assert.rejects(installManaged({ source, target, platform: 'linux-x64', shortcuts: false }), /recouvrantes/);
  }
  await assert.rejects(lstat(path.join(source, 'enfant')), { code: 'ENOENT' });
  assert.equal(await readFile(path.join(source, '.local/db.json'), 'utf8'), 'SOURCE SECRET MUST NOT COPY');
});

test('realpath détecte le recouvrement par lien dans un ancêtre', async t => {
  const { source, temporary } = await fixture(t);
  const alias = path.join(temporary, 'alias source');
  await symlink(source, alias, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(installManaged({
    source, target: path.join(alias, 'installation'), platform: 'linux-x64', shortcuts: false,
  }), /recouvrantes/);
  await assert.rejects(lstat(path.join(source, 'installation')), { code: 'ENOENT' });
});

test('cible via alias de répertoire : identité canonique et données conservées après refus de réinstallation', async t => {
  const { source, temporary } = await fixture(t);
  const parent = path.join(temporary, 'racine canonique été');
  const alias = path.join(temporary, 'alias de racine');
  await mkdir(parent);
  await symlink(parent, alias, process.platform === 'win32' ? 'junction' : 'dir');
  const target = path.join(alias, 'Ft_Next installé');
  const result = await installManaged({ source, target, platform: 'linux-x64', shortcuts: false });
  await assertSameDirectory(result.target, target);
  assert.equal(result.target, await realpath(path.join(parent, 'Ft_Next installé')));
  await writeFile(path.join(target, 'données utilisateur'), 'à conserver');
  await assert.rejects(installManaged({ source, target, platform: 'linux-x64', shortcuts: false }), /Cible existante refusée/);
  assert.equal(await readFile(path.join(result.target, 'données utilisateur'), 'utf8'), 'à conserver');
  assert.equal(await readFile(path.join(result.target, 'dist/index.html'), 'utf8'), '<html>préconstruit</html>');
  assert.equal(await readFile(path.join(source, '.local/db.json'), 'utf8'), 'SOURCE SECRET MUST NOT COPY');
});

test('checkout Git source/cible refusé, y compris fichier .git de worktree et ancêtres', async t => {
  const { source, target, temporary } = await fixture(t);
  await writeFile(path.join(source, '.git'), 'gitdir: /some/worktree');
  await assert.rejects(installManaged({ source, target, platform: 'linux-x64', shortcuts: false }), /Checkout Git refusé/);
  await rm(path.join(source, '.git'));
  const checkout = path.join(temporary, 'checkout');
  await mkdir(path.join(checkout, '.git'), { recursive: true });
  await assert.rejects(installManaged({
    source, target: path.join(checkout, 'nested', 'app'), platform: 'linux-x64', shortcuts: false,
  }), /Checkout Git refusé/);
  await assert.rejects(lstat(target), { code: 'ENOENT' });
});

test('home lui-même dépôt Git (dotfiles) : installation dans ~/.local/share acceptée, .git de home intact', async t => {
  const { source, temporary } = await fixture(t);
  const home = path.join(temporary, 'home dotfiles');
  await mkdir(home, { recursive: true });
  await writeFile(path.join(home, '.git'), 'gitdir: /home/user/.dotfiles');
  const target = path.join(home, '.local', 'share', 'ft_next');
  const result = await installManaged({ source, target, platform: 'linux-x64', shortcuts: false, home });
  await assertSameDirectory(result.target, target);
  assert.equal(await readFile(path.join(target, 'dist/index.html'), 'utf8'), '<html>préconstruit</html>');
  assert.equal(await readFile(path.join(home, '.git'), 'utf8'), 'gitdir: /home/user/.dotfiles');
});

test('home lien symbolique (NFS) vers un dépôt dotfiles : frontière canonique, installation dans ~/.local/share acceptée', async t => {
  const { source, temporary } = await fixture(t);
  const realhome = path.join(temporary, 'vrai home');
  await mkdir(realhome, { recursive: true });
  await writeFile(path.join(realhome, '.git'), 'gitdir: /home/user/.dotfiles');
  const linkedhome = path.join(temporary, 'lien home');
  await symlink(realhome, linkedhome, process.platform === 'win32' ? 'junction' : 'dir');
  // A real caller passes $HOME as the symlink, never its resolved target.
  const target = path.join(linkedhome, '.local', 'share', 'ft_next');
  const result = await installManaged({ source, target, platform: 'linux-x64', shortcuts: false, home: linkedhome });
  await assertSameDirectory(result.target, target);
  assert.equal(result.target, await realpath(path.join(realhome, '.local', 'share', 'ft_next')));
  assert.equal(await readFile(path.join(result.target, 'dist/index.html'), 'utf8'), '<html>préconstruit</html>');
  assert.equal(await readFile(path.join(realhome, '.git'), 'utf8'), 'gitdir: /home/user/.dotfiles');
});

test('checkout Git strictement sous home toujours refusé, même si home est un dépôt dotfiles', async t => {
  const { source, temporary } = await fixture(t);
  const home = path.join(temporary, 'home dotfiles');
  await mkdir(home, { recursive: true });
  await writeFile(path.join(home, '.git'), 'gitdir: /home/user/.dotfiles');
  const checkout = path.join(home, 'projets');
  await mkdir(path.join(checkout, '.git'), { recursive: true });
  // The refusal names the checkout below home, never home itself.
  await assert.rejects(installManaged({
    source, target: path.join(checkout, 'clone', 'ft_next'), platform: 'linux-x64', shortcuts: false, home,
  }), /Checkout Git refusé : .*projets\. Utiliser/);
  await assert.rejects(lstat(path.join(checkout, 'clone')), { code: 'ENOENT' });
});

test('home explicite appliqué aussi au contrôle de la source : payload extrait sous home dotfiles accepté (in-process)', async t => {
  const { source, temporary } = await fixture(t);
  const home = path.join(temporary, 'home dotfiles');
  await mkdir(path.join(home, 'Téléchargements'), { recursive: true });
  await writeFile(path.join(home, '.git'), 'gitdir: /home/user/.dotfiles');
  // Same field scenario as the CLI test below, through the programmatic entry
  // point: the source check must honour options.home like the target check.
  const downloaded = path.join(home, 'Téléchargements', 'payload');
  await rename(source, downloaded);
  const target = path.join(home, '.local', 'share', 'ft_next');
  const result = await installManaged({ source: downloaded, target, platform: 'linux-x64', shortcuts: false, home });
  await assertSameDirectory(result.target, target);
  assert.equal(await readFile(path.join(target, 'dist/index.html'), 'utf8'), '<html>préconstruit</html>');
  assert.equal(await readFile(path.join(home, '.git'), 'utf8'), 'gitdir: /home/user/.dotfiles');
});

test('source égale à home lui-même dépôt Git (dotfiles) : toujours refusée, la frontière n’épargne que ses ancêtres stricts', async t => {
  const { source, target, temporary } = await fixture(t);
  const home = path.join(temporary, 'home dotfiles');
  await rename(source, home);
  await writeFile(path.join(home, '.git'), 'gitdir: /home/user/.dotfiles');
  // The refusal names home itself: the start is always probed, only its strict
  // ancestors at or above home are skipped.
  await assert.rejects(installManaged({ source: home, target, platform: 'linux-x64', shortcuts: false, home }),
    /Checkout Git refusé : .*home dotfiles\. Utiliser/);
  await assert.rejects(lstat(target), { code: 'ENOENT' });
  assert.equal(await readFile(path.join(home, '.git'), 'utf8'), 'gitdir: /home/user/.dotfiles');
});

test('CLI avec HOME dépôt Git (dotfiles) : payload extrait sous HOME accepté comme source, checkout strictement dessous refusé', async t => {
  const platform = `${process.platform}-${process.arch}`;
  if (!['linux-x64', 'win32-x64', 'darwin-arm64'].includes(platform)) return t.skip('host unsupported');
  const { source, temporary } = await fixture(t, platform);
  const home = path.join(temporary, 'home dotfiles');
  await mkdir(home, { recursive: true });
  await writeFile(path.join(home, '.git'), 'gitdir: /home/user/.dotfiles');
  const localAppData = path.join(home, 'Local');
  const run = (...args: string[]) => spawnSync(process.execPath, [
    fileURLToPath(moduleUrl), ...args,
  ], {
    encoding: 'utf8', timeout: 15000,
    env: { ...process.env, HOME: home, USERPROFILE: home, PATH: '', LOCALAPPDATA: localAppData },
  });
  // Field scenario: payload extracted below home (e.g. ~/Downloads), default target.
  const downloaded = path.join(home, 'Téléchargements', 'payload');
  await mkdir(path.dirname(downloaded), { recursive: true });
  await rename(source, downloaded);
  const installed = run('--source', downloaded, '--no-shortcuts');
  assert.equal(installed.status, 0, installed.stderr);
  assert.match(installed.stdout, /Ft_Next installé/);
  const target = defaultInstallTarget(platform, { LOCALAPPDATA: localAppData }, home);
  assert.equal(await readFile(path.join(target, 'dist/index.html'), 'utf8'), '<html>préconstruit</html>');
  assert.equal(await readFile(path.join(home, '.git'), 'utf8'), 'gitdir: /home/user/.dotfiles');
  // Same boundary for the source: a checkout strictly below home is still refused.
  const checkout = path.join(home, 'projets');
  await mkdir(path.join(checkout, '.git'), { recursive: true });
  await rename(downloaded, path.join(checkout, 'payload'));
  const other = path.join(home, 'ailleurs', 'ft_next');
  const refused = run('--source', path.join(checkout, 'payload'), '--target', other, '--no-shortcuts');
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /Checkout Git refusé/);
  await assert.rejects(lstat(path.join(home, 'ailleurs')), { code: 'ENOENT' });
});

test('HOME vide (frontière dégénérée résolue au cwd) : frontière ignorée, un checkout englobant reste refusé', { skip: process.platform === 'win32' }, async t => {
  const platform = `${process.platform}-${process.arch}`;
  if (!['linux-x64', 'win32-x64', 'darwin-arm64'].includes(platform)) return t.skip('host unsupported');
  const { source, temporary } = await fixture(t, platform);
  const checkout = path.join(temporary, 'checkout');
  await mkdir(path.join(checkout, 'sous-dossier'), { recursive: true });
  await writeFile(path.join(checkout, '.git'), 'gitdir: /some/worktree');
  // $HOME='' makes os.homedir() return '' which resolves to the cwd: without the
  // degenerate-boundary guard the walk would stop there, before any probe.
  const target = path.join(checkout, 'sous-dossier', 'ft_next');
  const refused = spawnSync(process.execPath, [
    fileURLToPath(moduleUrl), '--source', source, '--target', target, '--no-shortcuts',
  ], {
    cwd: path.join(checkout, 'sous-dossier'), encoding: 'utf8', timeout: 15000,
    env: { ...process.env, HOME: '', PATH: '' },
  });
  assert.equal(refused.status, 1, refused.stderr + refused.stdout);
  assert.match(refused.stderr, /Checkout Git refusé : .*checkout\. Utiliser/);
  await assert.rejects(lstat(target), { code: 'ENOENT' });
});

test('cible existante/active/legacy même vide refusée ; secrets et fichiers utilisateur conservés', async t => {
  for (const active of [false, true]) {
    const { source, target } = await fixture(t);
    await mkdir(path.join(target, '.local'), { recursive: true });
    await writeFile(path.join(target, '.local/db.json'), 'EXISTING SECRET');
    await writeFile(path.join(target, 'notes utilisateur'), 'keep me');
    if (active) await writeFile(path.join(target, '.local/updater.lock'), '{"pid":1}');
    await assert.rejects(installManaged({ source, target, platform: 'linux-x64', shortcuts: false }), /Cible existante refusée.*adoption/s);
    assert.equal(await readFile(path.join(target, '.local/db.json'), 'utf8'), 'EXISTING SECRET');
    assert.equal(await readFile(path.join(target, 'notes utilisateur'), 'utf8'), 'keep me');
    await assert.rejects(lstat(path.join(target, 'dist')), { code: 'ENOENT' });
  }
  const { source, target } = await fixture(t);
  await mkdir(target);
  await assert.rejects(installManaged({ source, target, platform: 'linux-x64', shortcuts: false }), /Cible existante/);
  assert.deepEqual(await readdir(target), []);
});

test('échec de copie : rollback du staging sans cible partielle ni verrou résiduel', async t => {
  const { source, target, temporary } = await fixture(t);
  let copies = 0;
  await assert.rejects(installManaged({
    source, target, platform: 'linux-x64', shortcuts: false,
    copyFile: async (input: string, output: string, flags: number) => {
      if (++copies === 4) throw new Error('fixture ENOSPC');
      await copyFile(input, output, flags);
    },
  }), /fixture ENOSPC/);
  assert.equal(copies, 4);
  await assert.rejects(lstat(target), { code: 'ENOENT' });
  assert.deepEqual(await readdir(temporary), [path.basename(source)]);
  // A later retry is safe: no stale lock and no implicit "resume".
  await installManaged({ source, target, platform: 'linux-x64', shortcuts: false });
  assert.equal(await readFile(path.join(target, '.local/installation.json'), 'utf8').then(JSON.parse).then(value => value.mode), 'installed');
});

test('course avec cible apparue pendant la copie : aucun écrasement, code tiers conservé', async t => {
  const { source, target, temporary } = await fixture(t);
  let raced = false;
  await assert.rejects(installManaged({
    source, target, platform: 'linux-x64', shortcuts: false,
    copyFile: async (input: string, output: string, flags: number) => {
      if (!raced) {
        raced = true;
        await mkdir(target);
        await writeFile(path.join(target, 'nouveau fichier tiers'), 'do not overwrite');
      }
      await copyFile(input, output, flags);
    },
  }), { code: 'EEXIST' });
  assert.equal(await readFile(path.join(target, 'nouveau fichier tiers'), 'utf8'), 'do not overwrite');
  assert.deepEqual((await readdir(temporary)).sort(), [path.basename(source), path.basename(target)].sort());
});

test('course sur entrée cible : fichier ou dossier tiers conservé, publication no-replace et rollback sélectif', async t => {
  for (const relative of ['bootstrap.mjs', 'dist']) {
    const { source, target, temporary } = await fixture(t);
    let raced = false;
    await assert.rejects(installManaged({
      source, target, platform: 'linux-x64', shortcuts: false,
      beforeCommitEntry: async (item: string, output: string) => {
        if (item !== relative) return;
        raced = true;
        if (relative === 'dist') {
          await mkdir(output);
          await writeFile(path.join(output, 'fichier tiers'), 'foreign directory contents');
        } else await writeFile(output, 'foreign bootstrap');
      },
    }), /EEXIST.*Rollback incomplet, sauvegarde conservée/s);
    assert.equal(raced, true);
    const foreign = relative === 'dist' ? path.join(target, 'dist', 'fichier tiers') : path.join(target, relative);
    assert.equal(await readFile(foreign, 'utf8'), relative === 'dist' ? 'foreign directory contents' : 'foreign bootstrap');
    assert.deepEqual(await readdir(target), [relative]);
    const backups = (await readdir(temporary)).filter(name => name.startsWith('.ft-next-install-'));
    assert.equal(backups.length, 1);
    assert.equal(await readFile(path.join(temporary, backups[0], 'bootstrap.mjs'), 'utf8'), '// bootstrap');
    await assert.rejects(lstat(path.join(temporary, `.${path.basename(target)}.ft-next-install.lock`)), { code: 'ENOENT' });
  }
});

test('verrou d’un autre installateur refusé et préservé', async t => {
  const { source, target, temporary } = await fixture(t);
  const lock = path.join(temporary, `.${path.basename(target)}.ft-next-install.lock`);
  await writeFile(lock, 'other installer');
  await assert.rejects(installManaged({ source, target, platform: 'linux-x64', shortcuts: false }), /Installation concurrente/);
  assert.equal(await readFile(lock, 'utf8'), 'other installer');
  await assert.rejects(lstat(target), { code: 'ENOENT' });
});

test('payload incomplet/plateforme incorrecte refusés avant staging', async t => {
  const { source, target, temporary } = await fixture(t);
  await assert.rejects(installManaged({ source, target, platform: 'win32-x64', shortcuts: false }), /incompatible/);
  await assert.rejects(installManaged({ source, target, platform: 'linux-arm64', shortcuts: false }), /uniquement/);
  await rm(path.join(source, 'dist/index.html'));
  await assert.rejects(installManaged({ source, target, platform: 'linux-x64', shortcuts: false }), /Payload préconstruit incomplet/);
  assert.deepEqual(await readdir(temporary), [path.basename(source)]);
});

test('bootstrap, superviseur et noyau updater manquants : payload géré refusé avant staging', async t => {
  for (const relative of ['bootstrap.mjs', 'scripts/supervisor.mjs', 'scripts/update-core.mjs']) {
    const { source, target, temporary } = await fixture(t);
    await rm(path.join(source, relative));
    await assert.rejects(installManaged({ source, target, platform: 'linux-x64', shortcuts: false }),
      (error: Error) => error.message.includes('Payload préconstruit incomplet') && error.message.includes(relative));
    await assert.rejects(lstat(target), { code: 'ENOENT' });
    assert.deepEqual(await readdir(temporary), [path.basename(source)]);
  }
});

test('liens externes ou vers .local refusés sans recopier leur contenu', { skip: process.platform === 'win32' }, async t => {
  for (const secret of ['../.local/db.json', '../../outside secret']) {
    const { source, target, temporary } = await fixture(t);
    await writeFile(path.join(temporary, 'outside secret'), 'outside');
    await symlink(secret, path.join(source, 'src', 'escape'));
    await assert.rejects(installManaged({ source, target, platform: 'linux-x64', shortcuts: false }), /Lien symbolique hors payload/);
    await assert.rejects(lstat(target), { code: 'ENOENT' });
  }
});

test('liens relatifs de dépendances restent internes après installation', { skip: process.platform === 'win32' }, async t => {
  const { source, target } = await fixture(t);
  await mkdir(path.join(source, 'node_modules/.bin'));
  await symlink('../tsx/dist/loader.mjs', path.join(source, 'node_modules/.bin/tsx'));
  await installManaged({ source, target, platform: 'linux-x64', shortcuts: false });
  assert.equal(await readFile(path.join(target, 'node_modules/.bin/tsx'), 'utf8'), '// prod');
});

test('raccourcis Linux menu/bureau user pointent launch-desktop.sh et ne remplacent pas un fichier existant', async t => {
  const { source, target, temporary } = await fixture(t);
  const home = path.join(temporary, 'home isolé');
  const data = path.join(home, 'données XDG');
  const desktop = path.join(home, 'Bureau été');
  const menuFile = path.join(data, 'applications', 'com.ft_next.training.desktop');
  await mkdir(path.dirname(menuFile), { recursive: true });
  await writeFile(menuFile, 'user custom shortcut');
  const result = await installManaged({
    source, target, platform: 'linux-x64', home, env: { PATH: '', XDG_DATA_HOME: data },
    desktopDirectory: desktop,
  });
  assert.equal(await readFile(menuFile, 'utf8'), 'user custom shortcut');
  assert.equal(result.warnings.length, 1);
  const shortcut = await readFile(path.join(desktop, 'com.ft_next.training.desktop'), 'utf8');
  await assertSameDirectory(result.target, target);
  assert.equal(shortcut, linuxDesktopEntry(result.target));
  assert.match(shortcut, /^Exec=".*launch-desktop\.sh"$/m);
  assert.match(shortcut, /^Terminal=false$/m);
  assert.match(shortcut, /^Actions=stop;$/m);
  assert.match(shortcut, /^\[Desktop Action stop\]$/m);
  // Exec arguments are escaped twice (Exec quoting, then Desktop Entry string),
  // so each separator of a native Windows path becomes four backslashes.
  const sep = path.sep === '/' ? '\\/' : '\\\\{4}';
  assert.match(shortcut, new RegExp(`^Exec=".*runtime${sep}bin${sep}node" ".*scripts${sep}supervisor\\.mjs" --stop$`, 'm'));
  // Windows has no POSIX execute bits: chmod only toggles read-only there.
  if (process.platform !== 'win32')
    assert.equal((await stat(path.join(result.target, 'launch-desktop.sh'))).mode & 0o777, 0o755);
  assert.doesNotMatch(shortcut, /launch-next|python|powershell/i);
});

test('format .desktop échappe pourcentages, guillemets, dollars, backticks et sauts de ligne', { skip: process.platform === 'win32' }, () => {
  const entry = linuxDesktopEntry(os.tmpdir() + '/été "quote" $HOME `tick` %field\\slash\nline');
  const exec = entry.split('\n').find((line: string) => line.startsWith('Exec='));
  assert.ok(exec);
  assert.ok(exec.includes('%%field'));
  assert.ok(exec.includes('\\\\$HOME'));
  assert.ok(exec.includes('\\\\`tick\\\\`'));
  assert.ok(exec.includes('\\\\\"quote\\\\\"'));
  assert.ok(exec.includes('\\\\\\\\slash\\nline'));
  assert.equal(entry.split('\n').filter((line: string) => line.startsWith('Exec=')).length, 2);
});

test('CLI offline --source --target --no-shortcuts fonctionne sans Node système, npm ou Podman sur PATH', async t => {
  const platform = `${process.platform}-${process.arch}`;
  if (!['linux-x64', 'win32-x64', 'darwin-arm64'].includes(platform)) return t.skip('host unsupported');
  const { source, target, temporary } = await fixture(t, platform);
  const home = path.join(temporary, 'home jamais touché');
  const result = spawnSync(process.execPath, [
    fileURLToPath(moduleUrl), '--source', source, '--target', target, '--no-shortcuts',
  ], {
    encoding: 'utf8', timeout: 15000,
    env: { ...process.env, HOME: home, USERPROFILE: home, PATH: '', LOCALAPPDATA: path.join(home, 'Local') },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Ft_Next installé/);
  assert.match(result.stdout, /Podman absent ou inaccessible/);
  await assert.rejects(lstat(home), { code: 'ENOENT' });
  assert.equal(JSON.parse(await readFile(path.join(target, '.local/installation.json'), 'utf8')).mode, 'installed');
});

test('CLI journal durable exclusif : diagnostic complet hors payload, sans secrets', async t => {
  const platform = `${process.platform}-${process.arch}`;
  if (!['linux-x64', 'win32-x64', 'darwin-arm64'].includes(platform)) return t.skip('host unsupported');
  const { source, target, temporary } = await fixture(t, platform);
  const logfile = path.join(temporary, 'diagnostic durable été', 'failure.log');
  await rm(path.join(source, 'bootstrap.mjs'));
  const args = [
    fileURLToPath(moduleUrl), '--source', source, '--target', target, '--no-shortcuts', '--log-file', logfile,
  ];
  const result = spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 15000 });
  assert.equal(result.status, 1);
  const log = await readFile(logfile, 'utf8');
  assert.match(log, /Payload préconstruit incomplet.*bootstrap\.mjs/);
  assert.doesNotMatch(log, /SOURCE SECRET|TOKEN=|_authToken/);
  const retry = spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 15000 });
  assert.equal(retry.status, 1);
  assert.match(retry.stderr, /EEXIST/);
  assert.equal(await readFile(logfile, 'utf8'), log);
  const inside = spawnSync(process.execPath, [
    fileURLToPath(moduleUrl), '--source', source, '--target', target, '--log-file', path.join(target, 'private.log'),
  ], { encoding: 'utf8', timeout: 15000 });
  assert.equal(inside.status, 1);
  assert.match(inside.stderr, /hors du payload et de la racine cible/);
  await assert.rejects(lstat(target), { code: 'ENOENT' });
});

test('script raccourcis Windows : temporaire unique, Move no-replace et nettoyage, chemins Unicode sans interpolation', () => {
  const script = windowsShortcutScript("C:\\Users\\été 'quote' $env:HOME\\Ft_Next");
  assert.ok(script.includes("$root = 'C:\\Users\\été ''quote'' $env:HOME\\Ft_Next'"));
  assert.match(script, /Guid\]::NewGuid\(\)/);
  assert.match(script, /CreateShortcut\(\$temporary\)/);
  assert.match(script, /\$link\.WindowStyle = 7/);
  assert.match(script, /TargetPath = Join-Path \$root 'launch-desktop\.cmd'/);
  assert.match(script, /\[IO\.File\]::Move\(\$temporary, \$file\)/);
  assert.match(script, /finally \{\s+\[IO\.File\]::Delete\(\$temporary\)/);
  assert.doesNotMatch(script, /CreateShortcut\(\$file\)|Move\(\$temporary,\s*\$file,|Move-Item|Test-Path -LiteralPath \$file/);
});

test('Windows natif : création de raccourci et concurrent apparu avant Move conservé', { skip: process.platform !== 'win32' }, async t => {
  const { source, temporary } = await fixture(t, 'win32-x64');
  const folder = path.join(temporary, "raccourcis été 'quote'");
  const executable = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  // A Windows PowerShell 5.1 + COM run usually takes ~3 s on CI but once
  // exceeded 15 s on a fresh runner; this test checks semantics, not speed.
  function run(script: string) {
    return spawnSync(executable, [
      '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64'),
    ], { encoding: 'utf8', timeout: 60000, windowsHide: true });
  }
  const failure = (result: ReturnType<typeof run>) =>
    `status=${result.status} signal=${result.signal} error=${result.error?.message ?? ''}\n${result.stderr}`;
  const script = windowsShortcutScript(source, [folder]);
  const race = run(script.replace('[IO.File]::Move($temporary, $file)',
    "[IO.File]::WriteAllText($file, 'foreign shortcut'); [IO.File]::Move($temporary, $file)"));
  assert.equal(race.status, 0, failure(race));
  const file = path.join(folder, 'Ft_Next.lnk');
  assert.equal(await readFile(file, 'utf8'), 'foreign shortcut');
  assert.deepEqual(await readdir(folder), ['Ft_Next.lnk']);
  await rm(file);
  const success = run(script);
  assert.equal(success.status, 0, failure(success));
  assert.ok((await stat(file)).size > 0);
  assert.deepEqual(await readdir(folder), ['Ft_Next.lnk']);
});

test('contrat setup isolé : /DIR effectif partout, /NOSHORTCUTS transmis, ancien /TARGET refusé', async () => {
  const inno = await readFile(path.join(repo, 'scripts/windows-installer.iss'), 'utf8');
  assert.match(inno, /function EffectiveTarget\(Param: String\): String/);
  assert.match(inno, /Result := ExpandConstant\('\{param:DIR\}'\)/);
  assert.match(inno, /Result := RemoveBackslashUnlessRoot\(ExpandFileName\(Result\)\)/);
  assert.match(inno, /Target := EffectiveTarget\(''\);\s+Result := not DirExists\(Target\) and not FileExists\(Target\)/);
  assert.match(inno, /Payload \+ '" --target "' \+ EffectiveTarget\(''\)/);
  assert.match(inno, /Filename: "\{code:EffectiveTarget\}\\launch-desktop\.cmd"/);
  assert.match(inno, /CompareText\(ParamStr\(I\), '\/NOSHORTCUTS'\) = 0/);
  assert.match(inno, /if NoShortcuts then\s+Parameters := Parameters \+ ' --no-shortcuts'/);
  assert.match(inno, /Check: not NoShortcuts/);
  assert.match(inno, /if ExpandConstant\('\{param:DIR\}'\) <> '' then\s+LogDirectory := ExtractFileDir\(EffectiveTarget\(''\)\) \+ '\\Ft_Next-InstallerLogs'/);
  assert.match(inno, /CompareText\(Copy\(ParamStr\(I\), 1, 8\), '\/TARGET='\) = 0/);
  assert.match(inno, /SuppressibleMsgBox\('Parametre \/TARGET non pris en charge/);
  assert.doesNotMatch(inno, /WizardDirValue|\{app\}\\launch\.cmd|--target "' \+ ExpandConstant\('\{localappdata\}/);
});

test('invariant HOME Inno : accepte l’arbre Windows observé et ses préfixes alternatifs', async t => {
  const { temporary } = await fixture(t);
  for (const [local, roaming] of [['AppData/Local', 'AppData/Roaming'], ['Local', 'Roaming']]) {
    const home = path.join(temporary, local === 'Local' ? 'profil alternatif' : 'profil observé');
    const explorer = `${local}/Microsoft/Windows/Explorer`;
    const files = ['1280', '16', '1920', '256', '2560', '32', '48', '768', '96', 'custom_stream', 'exif', 'idx', 'sr', 'wide', 'wide_alternate']
      .map(suffix => `${explorer}/iconcache_${suffix}.db`);
    files.push(`${roaming}/Microsoft/Windows/Start Menu/desktop.ini`,
      `${roaming}/Microsoft/Windows/Start Menu/Programs/desktop.ini`);
    for (const relative of files) {
      const file = path.join(home, relative);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, 'fixture métadonnée OS');
    }
    await mkdir(path.join(home, 'Local/Microsoft/Windows/Caches'), { recursive: true });
    await mkdir(path.join(home, local, 'Microsoft/Windows/Caches'), { recursive: true });
    await assertNoApplicationHomeData(home);
  }
});

test('invariant HOME Inno : refuse fichiers applicatifs, métadonnées inconnues/mal placées et dossiers applicatifs', async t => {
  const { temporary } = await fixture(t);
  const home = path.join(temporary, 'profil synthétique');
  await assertNoApplicationHomeData(home);
  const shell = path.join(home, 'Roaming', 'Microsoft', 'Windows', 'Start Menu', 'Programs');
  await mkdir(shell, { recursive: true });
  await assertNoApplicationHomeData(home);
  const unexpected = ['Roaming/Microsoft/Windows/Start Menu/Programs/Ft_Next.lnk',
    'Local/installer.log', '.env', '.local/db.json', 'Local/Ft_Next/bootstrap.mjs',
    'Local/Microsoft/Windows/Explorer/iconcache_unknown.db', 'Local/Microsoft/Windows/Explorer/iconcache_secret.db',
    'desktop.ini', 'Roaming/Microsoft/Windows/Start Menu/Programs/Programs/desktop.ini'];
  for (const [index, relative] of unexpected.entries()) {
    const isolated = path.join(temporary, `profil refusé ${index}`);
    const file = path.join(isolated, relative);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, 'fixture');
    await assert.rejects(assertNoApplicationHomeData(isolated),
      (error: Error) => error.message.includes('Arbre HOME synthétique') && error.message.includes(path.basename(file)));
  }
  // Even an empty accidental default installation directory is forbidden.
  await mkdir(path.join(home, 'Local', 'Ft_Next'), { recursive: true });
  await assert.rejects(assertNoApplicationHomeData(home), /Ft_Next/);
});

test('invariant HOME Inno : refuse un lien même sous un nom de métadonnée autorisé', async t => {
  const { temporary } = await fixture(t);
  const home = path.join(temporary, 'profil lien');
  const privateDirectory = path.join(temporary, 'répertoire privé');
  const file = path.join(home, 'Local/Microsoft/Windows/Explorer/iconcache_16.db');
  await mkdir(privateDirectory);
  await writeFile(path.join(privateDirectory, '.env'), 'CONTENU PRIVE NON LU');
  await mkdir(path.dirname(file), { recursive: true });
  await symlink(privateDirectory, file, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(assertNoApplicationHomeData(home), (error: Error) =>
    error.message.includes('Arbre HOME synthétique') && error.message.includes('iconcache_16.db') &&
    error.message.includes('link') && !error.message.includes('CONTENU PRIVE NON LU'));
});

test('Windows natif avec Inno : /DIR temporaire et /NOSHORTCUTS, refus de cible existante', { skip: process.platform !== 'win32' }, async t => {
  const compiler = process.env.FT_NEXT_TEST_ISCC || path.join(
    process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Inno Setup 6', 'ISCC.exe',
  );
  try { await stat(compiler); } catch { return t.skip('Inno Setup 6 absent ; FT_NEXT_TEST_ISCC permet de préciser son chemin'); }
  const { source, target, temporary } = await fixture(t, 'win32-x64');
  await copyFile(process.execPath, path.join(source, 'runtime/node.exe'));
  await copyFile(fileURLToPath(moduleUrl), path.join(source, 'scripts/install-managed.mjs'));
  const output = path.join(temporary, 'setup compilé');
  await mkdir(output);
  const compiled = spawnSync(compiler, [
    '/Qp', `/DPayloadDir=${source}`, `/DOutputDir=${output}`, '/DAppVersion=1.2.3',
    path.join(repo, 'scripts/windows-installer.iss'),
  ], { encoding: 'utf8', timeout: 180000, windowsHide: true });
  assert.equal(compiled.status, 0, compiled.stdout + compiled.stderr);
  const exe = path.join(output, 'Ft_Next-v1.2.3-win32-x64-setup.exe');
  const isolatedHome = path.join(temporary, 'home jamais ecrit');
  const runtimeTemp = path.join(temporary, 'temp setup');
  await mkdir(runtimeTemp);
  const args = ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/SP-', `/DIR=${target}`, '/NOSHORTCUTS'];
  const env = { ...process.env, HOME: isolatedHome, USERPROFILE: isolatedHome,
    LOCALAPPDATA: path.join(isolatedHome, 'Local'), APPDATA: path.join(isolatedHome, 'Roaming'),
    TEMP: runtimeTemp, TMP: runtimeTemp, PATH: '' };
  const installed = spawnSync(exe, args, { env, encoding: 'utf8', timeout: 180000, windowsHide: true });
  assert.equal(installed.status, 0, installed.stdout + installed.stderr);
  assert.equal(JSON.parse(await readFile(path.join(target, '.local/installation.json'), 'utf8')).mode, 'installed');
  assert.equal(await readFile(path.join(target, 'bootstrap.mjs'), 'utf8'), '// bootstrap');
  assert.deepEqual(await readdir(path.join(target, '.local')), ['installation.json']);
  assert.ok((await readdir(path.join(temporary, 'Ft_Next-InstallerLogs'))).some(name => name.endsWith('.log')));
  t.diagnostic(await assertNoApplicationHomeData(isolatedHome));
  await writeFile(path.join(target, 'donnees tiers'), 'keep');
  const refused = spawnSync(exe, args, { env, encoding: 'utf8', timeout: 30000, windowsHide: true });
  assert.notEqual(refused.status, 0, refused.stdout + refused.stderr);
  assert.equal(await readFile(path.join(target, 'donnees tiers'), 'utf8'), 'keep');
  t.diagnostic(await assertNoApplicationHomeData(isolatedHome));
});

test('wrappers et setup : runtime embarqué, privilèges user, pas npm/build/installation système ni désinstallation destructive', async () => {
  const linux = await readFile(path.join(repo, 'install.sh'), 'utf8');
  const ps = await readFile(path.join(repo, 'Install-Ft_Next.ps1'), 'utf8');
  const cmd = await readFile(path.join(repo, 'Install-Ft_Next.cmd'), 'utf8');
  const inno = await readFile(path.join(repo, 'scripts/windows-installer.iss'), 'utf8');
  assert.match(linux, /exec "\$NODE" "\$ROOT\/scripts\/install-managed\.mjs" --source "\$ROOT" "\$@"/);
  assert.match(ps, /Join-Path \$PSScriptRoot 'runtime\\node\.exe'/);
  assert.match(ps, /& \$node @arguments/);
  assert.match(ps, /Join-Path \$env:LOCALAPPDATA 'Ft_Next'/);
  assert.match(cmd, /setlocal DisableDelayedExpansion/i);
  assert.doesNotMatch(cmd, /ExecutionPolicy\s+Bypass|%\*/i);
  assert.match(inno, /#ifndef PayloadDir/);
  assert.match(inno, /#ifndef OutputDir/);
  assert.match(inno, /#ifndef AppVersion/);
  assert.match(inno, /OutputBaseFilename=Ft_Next-v\{#AppVersion\}-win32-x64-setup/);
  assert.match(inno, /DefaultDirName=\{localappdata\}\\Ft_Next/);
  assert.match(inno, /PrivilegesRequired=lowest/);
  assert.match(inno, /CreateAppDir=no/);
  assert.match(inno, /Uninstallable=no/);
  assert.match(inno, /Result := not DirExists\(Target\) and not FileExists\(Target\)/);
  assert.match(inno, /unchecked/);
  assert.match(inno, /\{localappdata\}\\Ft_Next-InstallerLogs/);
  assert.match(inno, /--log-file/);
  assert.match(inno, /chemins de recuperation : ' \+ LogFile/);
  assert.match(inno, /SaveStringToFile\(LogFile/);
  for (const script of [linux, ps, cmd, inno])
    assert.doesNotMatch(script, /(?:sudo|winget|npm (?:ci|install|run build)|podman (?:start|machine|volume rm)|Remove-Item)/i);
});

test('bundle .app macOS : exécutable shell constant, chemin échappé pour sh, plist sans interpolation', () => {
  const bundle = macosAppBundle("/Users/été/Library/Application Support/it's $HOME `x`/Ft_Next", '1.2.3<&>');
  assert.equal(bundle.executable,
    "#!/bin/sh\nexec /bin/sh '/Users/été/Library/Application Support/it'\\''s $HOME `x`/Ft_Next/launch-desktop.sh'\n");
  assert.match(bundle.infoPlist, /<key>CFBundleExecutable<\/key><string>Ft_Next<\/string>/);
  assert.match(bundle.infoPlist, /<key>CFBundleIdentifier<\/key><string>com\.ft_next\.training<\/string>/);
  assert.match(bundle.infoPlist, /<string>1\.2\.3&lt;&amp;&gt;<\/string>/);
  assert.doesNotMatch(bundle.infoPlist, /Application Support/);
});

test('installation macOS : application créée dans ~/Applications, jamais écrasée', { skip: process.platform === 'win32' }, async t => {
  const { source, target, temporary } = await fixture(t, 'darwin-arm64');
  const applicationsDirectory = path.join(temporary, 'Applications utilisateur');
  const result = await installManaged({ source, target, platform: 'darwin-arm64', applicationsDirectory });
  assert.deepEqual(result.warnings, []);
  const app = path.join(applicationsDirectory, 'Ft_Next.app');
  const executable = path.join(app, 'Contents', 'MacOS', 'Ft_Next');
  assert.equal(await readFile(executable, 'utf8'), macosAppBundle(result.target, '1.2.3').executable);
  assert.equal((await stat(executable)).mode & 0o777, 0o755);
  assert.equal(await readFile(path.join(app, 'Contents', 'Info.plist'), 'utf8'), macosAppBundle(result.target, '1.2.3').infoPlist);
  assert.deepEqual((await readdir(applicationsDirectory)).sort(), ['Ft_Next.app']);
  // A second installation elsewhere keeps the user's existing application bundle.
  const other = await fixture(t, 'darwin-arm64');
  const second = await installManaged({ source: other.source, target: other.target, platform: 'darwin-arm64', applicationsDirectory });
  assert.equal(second.warnings.length, 1);
  assert.match(second.warnings[0], /Application existante conservée/);
  assert.equal(await readFile(executable, 'utf8'), macosAppBundle(result.target, '1.2.3').executable);
  assert.deepEqual((await readdir(applicationsDirectory)).sort(), ['Ft_Next.app']);
});
