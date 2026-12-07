import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import { win32 } from 'node:path';
import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';

const exec = promisify(execFile);
export const unavailable = 'unavailable';
const MiB = 1024 ** 2;
const pageFileQuery = [
  "$ErrorActionPreference = 'Stop'",
  '$total = 0L; $used = 0L',
  'foreach ($file in Get-CimInstance -ClassName Win32_PageFileUsage) {',
  '  $total += $file.AllocatedBaseSize; $used += $file.CurrentUsage',
  '}',
  '[Console]::WriteLine("{0} {1}", $total, $used)',
].join('\n');

export const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

function ioPressure(read) {
  try {
    const pressure = read('/proc/pressure/io', 'utf8');
    const avg10 = kind => {
      const value = pressure.match(new RegExp(`^${kind} avg10=(\\d+(?:\\.\\d+)?)\\s`, 'm'))?.[1];
      return value === undefined ? unavailable : Number(value);
    };
    return { some: avg10('some'), full: avg10('full') };
  } catch {
    return unavailable;
  }
}

function loadAverages(system) {
  return system.platform() === 'win32' ? unavailable : system.loadavg();
}

export function load({ system = os, read = readFileSync } = {}) {
  const averages = loadAverages(system);
  return {
    loadavg: averages === unavailable ? unavailable : averages.map(value => value.toFixed(2)).join(' '),
    ioAvg10: system.platform() === 'linux' ? ioPressure(read) : unavailable,
    memory: { totalBytes: system.totalmem(), freeBytes: system.freemem() },
  };
}

export function clock() {
  const start = load();
  const now = performance.now();
  return () => ({ ms: +(performance.now() - now).toFixed(2), start, end: load() });
}

export function compactTimings(value) {
  if (!value || typeof value !== 'object') return value;
  if (typeof value.ms === 'number' && value.start?.loadavg !== undefined && value.end?.loadavg !== undefined) {
    const { start, end, ...timing } = value;
    return timing;
  }
  if (Array.isArray(value)) return value.map(compactTimings);
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, compactTimings(item)]));
}

export async function measured(operation) {
  const stop = clock();
  try { return { value: await operation(), timing: stop() }; }
  catch (error) { return { error: String(error), errorCode: error?.code, timing: stop() }; }
}

function swapFraction(swap) {
  if (swap === unavailable) return unavailable;
  return swap.totalBytes ? (swap.totalBytes - swap.freeBytes) / swap.totalBytes : 0;
}

export async function hostPressure({ system = os, readSwap = swapUsage } = {}) {
  const swap = await readSwap({ platform: system.platform() });
  const averages = loadAverages(system);
  return { load1: averages === unavailable ? unavailable : averages[0], swap: swapFraction(swap) };
}

function swapCounters(totalBytes, freeBytes) {
  return Number.isSafeInteger(totalBytes) && Number.isSafeInteger(freeBytes) && freeBytes >= 0 && freeBytes <= totalBytes
    ? { totalBytes, freeBytes } : unavailable;
}

export async function swapUsage({ platform = os.platform(), read = readFileSync, run = exec, signal } = {}) {
  try {
    if (platform === 'linux') {
      const mem = read('/proc/meminfo', 'utf8');
      const total = mem.match(/^SwapTotal:[ \t]+(\d+) kB$/m)?.[1];
      const free = mem.match(/^SwapFree:[ \t]+(\d+) kB$/m)?.[1];
      return swapCounters(Number(total) * 1024, Number(free) * 1024);
    }
    if (platform === 'win32') {
      const powershell = win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
      const { stdout } = await run(powershell, ['-NoProfile', '-NonInteractive', '-Command', pageFileQuery],
        { encoding: 'utf8', timeout: 15000, windowsHide: true, signal });
      const match = /^(\d+) (\d+)$/.exec(stdout.trim());
      if (!match) return unavailable;
      const [, total, used] = match.map(Number);
      return swapCounters(total * MiB, (total - used) * MiB);
    }
    if (platform === 'darwin') {
      const { stdout } = await run('/usr/sbin/sysctl', ['-n', 'vm.swapusage'],
        { encoding: 'utf8', timeout: 5000, env: { ...process.env, LC_ALL: 'C' }, signal });
      const match = /^total = (\d+\.\d+)M\s+used = \d+\.\d+M\s+free = (\d+\.\d+)M/.exec(stdout);
      if (!match) return unavailable;
      return swapCounters(Math.round(Number(match[1]) * MiB), Math.round(Number(match[2]) * MiB));
    }
  } catch {
    signal?.throwIfAborted();
  }
  return unavailable;
}

export async function swapReady(signal, { readSwap = swapUsage, wait = sleep } = {}) {
  while (true) {
    signal?.throwIfAborted();
    const swap = await readSwap({ signal });
    signal?.throwIfAborted();
    if (swap === unavailable || swapFraction(swap) <= 0.9) return { swap };
    await wait(15000, undefined, { signal });
  }
}
