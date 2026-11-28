import { setTimeout as sleep } from 'node:timers/promises';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';

export const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

export function load() {
  const loadavg = readFileSync('/proc/loadavg', 'utf8').trim();
  const pressure = readFileSync('/proc/pressure/io', 'utf8').trim();
  const ioAvg10 = Object.fromEntries([...pressure.matchAll(/^(some|full) avg10=([\d.]+)/gm)]
    .map(([, kind, number]) => [kind, Number(number)]));
  return { loadavg, ioAvg10 };
}

export function clock() {
  const start = load();
  const now = performance.now();
  return () => ({ ms: +(performance.now() - now).toFixed(2), start, end: load() });
}

export async function measured(operation) {
  const stop = clock();
  try { return { value: await operation(), timing: stop() }; }
  catch (error) { return { error: String(error), errorCode: error?.code, timing: stop() }; }
}

export function swapFraction() {
  const mem = readFileSync('/proc/meminfo', 'utf8');
  const total = Number(mem.match(/^SwapTotal:\s+(\d+)/m)?.[1] ?? 0);
  const free = Number(mem.match(/^SwapFree:\s+(\d+)/m)?.[1] ?? 0);
  return total ? (total - free) / total : 0;
}

export function hostPressure() {
  return { load1: Number(readFileSync('/proc/loadavg', 'utf8').split(' ')[0]), swap: swapFraction() };
}

export async function swapReady(signal) {
  while (true) {
    signal?.throwIfAborted();
    if (swapFraction() <= 0.9) return;
    await sleep(15000, undefined, { signal });
  }
}
