import {execFile} from 'node:child_process';
import {constants} from 'node:fs';
import {access, lstat, rm, stat, writeFile} from 'node:fs/promises';
import {promisify} from 'node:util';
import path from 'node:path';

const exec = promisify(execFile);
function check(condition, message) {
  if (!condition) throw new Error(message);
}
const powershell = () => path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

// Resolve tar through PATH without a shell: only absolute PATH entries are
// honoured and the candidate must be a regular executable file. Absolute
// /usr/bin/tar does not exist on every Linux distribution (NixOS, home prefixes).
export async function resolveTar({env = process.env, platform = process.platform} = {}) {
  const name = platform === 'win32' ? 'tar.exe' : 'tar';
  for (const directory of (env.PATH ?? '').split(path.delimiter)) {
    if (!path.isAbsolute(directory)) continue;
    const candidate = path.join(directory, name);
    try {
      if (!(await stat(candidate)).isFile()) continue;
      await access(candidate, constants.X_OK);
      return candidate;
    } catch (error) {
      if (['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM'].includes(error.code)) continue;
      throw error;
    }
  }
  throw new Error('tar introuvable dans PATH (exécutable régulier requis).');
}

export async function extractPortable({archive, destination, platform, tar}) {
  check(platform === `${process.platform}-${process.arch}`, 'Native payload smoke required');
  const source = path.resolve(archive);
  if (platform !== 'win32-x64') {
    const executable = tar ?? await resolveTar();
    check(typeof executable === 'string' && path.isAbsolute(executable), 'Absolute tar executable required');
    const listing = (await exec(executable, ['-tzf', source], {maxBuffer: 16 * 1024 ** 2})).stdout;
    const entries = listing.trimEnd().split('\n');
    check(entries.length > 1 && entries.every(name => {
      const parts = name.replace(/\/$/, '').split('/');
      return parts[0] === 'Ft_Next' && parts.every(part => part && part !== '.' && part !== '..' && !/[\\\x00-\x1f]/.test(part));
    }), 'Unsafe portable archive paths');
    await exec(executable, ['-xzf', source, '-C', destination]);
  } else {
    const script = path.join(destination, 'expand-portable.ps1');
    await writeFile(script, [
      'param([string]$Archive, [string]$Destination)',
      '$ErrorActionPreference = "Stop"',
      'Add-Type -AssemblyName System.IO.Compression.FileSystem',
      '$zip = [System.IO.Compression.ZipFile]::OpenRead($Archive)',
      'try {',
      '  if ($zip.Entries.Count -lt 2) { throw "Empty portable archive" }',
      '  foreach ($entry in $zip.Entries) {',
      '    $name = $entry.FullName.Replace("\\", "/").TrimEnd("/")',
      '    $parts = $name.Split("/")',
      '    if ($parts[0] -cne "Ft_Next") { throw "Invalid portable root" }',
      '    foreach ($part in $parts) {',
      '      if (-not $part -or $part -eq "." -or $part -eq ".." -or $part.Contains(":")) { throw "Unsafe archive path" }',
      '    }',
      '  }',
      '} finally { $zip.Dispose() }',
      '[System.IO.Compression.ZipFile]::ExtractToDirectory($Archive, $Destination)',
    ].join('\r\n'));
    try {
      await exec(powershell(), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, source, destination]);
    } finally { await rm(script, {force: true}); }
  }
  const payload = path.join(destination, 'Ft_Next');
  check((await lstat(payload)).isDirectory(), 'Missing portable payload');
  return payload;
}
