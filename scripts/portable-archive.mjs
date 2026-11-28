import {execFile} from 'node:child_process';
import {lstat, rm, writeFile} from 'node:fs/promises';
import {promisify} from 'node:util';
import path from 'node:path';

const exec = promisify(execFile);
function check(condition, message) {
  if (!condition) throw new Error(message);
}
const powershell = () => path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

export async function extractPortable({archive, destination, platform}) {
  check(platform === `${process.platform}-x64` && process.arch === 'x64', 'Native payload smoke required');
  const source = path.resolve(archive);
  if (platform === 'linux-x64') {
    const listing = (await exec('/usr/bin/tar', ['-tzf', source], {maxBuffer: 16 * 1024 ** 2})).stdout;
    const entries = listing.trimEnd().split('\n');
    check(entries.length > 1 && entries.every(name => {
      const parts = name.replace(/\/$/, '').split('/');
      return parts[0] === 'Ft_Next' && parts.every(part => part && part !== '.' && part !== '..' && !/[\\\x00-\x1f]/.test(part));
    }), 'Unsafe portable archive paths');
    await exec('/usr/bin/tar', ['-xzf', source, '-C', destination]);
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
