import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';

const readFileSync = fs.readFileSync;

if (process.platform === 'win32') {
  fs.readFileSync = function (file, options) {
    if (file !== '/proc/meminfo') return readFileSync(file, options);

    const query = [
      "$ErrorActionPreference = 'Stop'",
      '$pageFiles = @(Get-CimInstance -ClassName Win32_PageFileUsage)',
      '$total = 0L; $used = 0L',
      'foreach ($file in $pageFiles) { $total += $file.AllocatedBaseSize; $used += $file.CurrentUsage }',
      '[Console]::WriteLine("{0} {1}", $total * 1024L, [Math]::Max(0L, $total - $used) * 1024L)',
    ].join('\n');
    const counters = execFileSync(
      'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', query],
      { encoding: 'utf8', timeout: 15000, windowsHide: true },
    ).trim();
    const match = /^(\d+) (\d+)$/.exec(counters);
    if (!match || Number(match[2]) > Number(match[1])) throw new Error('Invalid Windows page-file counters');

    const contents = 'SwapTotal: ' + match[1] + ' kB\nSwapFree: ' + match[2] + ' kB\n';
    const encoding = typeof options === 'string' ? options : options?.encoding;
    return encoding ? Buffer.from(contents).toString(encoding) : Buffer.from(contents);
  };
  syncBuiltinESMExports();
}
