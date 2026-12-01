import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { swapReady } from '../../src/timing.mjs';

const execute = promisify(execFile);
const statusPath = '/mnt/c/Users/Katie/pc-kit/storage-protection-status.json';
const powershell = '/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe';
const poolQuery = "$ErrorActionPreference = 'Stop'; $pool = Get-StoragePool -FriendlyName 'Main Drive'; $pool.Size - $pool.AllocatedSize";

async function poolReserve(signal) {
  const { stdout } = await execute(powershell, ['-NoProfile', '-NonInteractive', '-Command', poolQuery],
    { signal, timeout: 600000 });
  return Number.parseInt(stdout.trim(), 10) / 1024 ** 3;
}

export async function storageStatus({ signal, read = readFile, query = poolReserve, now = Date.now } = {}) {
  let report;
  try {
    report = JSON.parse((await read(statusPath, { encoding: 'utf8', signal })).replace(/^\uFEFF/, ''));
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  const age = now() - Date.parse(report.CheckedUtc);
  const physicalReserveGiB = age >= 0 && age < 120000 ? report.PhysicalReserveGiB : await query(signal);
  if (!Number.isFinite(physicalReserveGiB)) throw new SyntaxError('Invalid physical storage reserve.');
  return { phase: report.Phase, pausedByGuard: report.PausedByGuard, physicalReserveGiB };
}

export function storagePaused(status) {
  return status?.pausedByGuard === true || status?.phase === 'critical' || status?.physicalReserveGiB < 20;
}

export async function waitForHost(signal, onStatus) {
  let previous;
  while (true) {
    await swapReady(signal);
    let status;
    try {
      status = await storageStatus({ signal });
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      // The Windows guard can rewrite the file while the runner reads it.
      await delay(250, undefined, { signal });
      continue;
    }
    const snapshot = JSON.stringify(status) ?? 'unavailable';
    if (snapshot !== previous) onStatus?.(snapshot);
    previous = snapshot;
    const meminfo = process.platform === 'linux' ? await readFile('/proc/meminfo', { encoding: 'utf8', signal }) : '';
    const availableKiB = Number(/^MemAvailable:\s+(\d+) kB$/m.exec(meminfo)?.[1] ?? Infinity);
    if (!storagePaused(status) && availableKiB >= 1572864) return;
    await delay(10000, undefined, { signal });
  }
}
