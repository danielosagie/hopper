import assert from 'node:assert/strict';
import test from 'node:test';
import { hostPressure, load, swapReady, swapUsage } from '../src/timing.mjs';

const MiB = 1024 ** 2;
const memory = { totalBytes: 1024, freeBytes: 256 };
const system = platform => ({ platform: () => platform, loadavg: () => [0.1, 0.2, 0.3], totalmem: () => 1024, freemem: () => 256 });
const missing = () => { throw new Error('Metric is missing'); };
const pressure = 'some avg10=0.13 avg60=0.00 avg300=0.00 total=25\nfull avg10=0.04 avg60=0.00 avg300=0.00 total=12\n';

test('load uses Node memory counters on each platform and Linux I/O pressure when available', () => {
  const files = [];
  const read = file => { files.push(file); return pressure; };
  assert.deepEqual(load({ system: system('win32'), read }), { loadavg: 'unavailable', ioAvg10: 'unavailable', memory });
  assert.deepEqual(load({ system: system('darwin'), read }), { loadavg: '0.10 0.20 0.30', ioAvg10: 'unavailable', memory });
  assert.deepEqual(load({ system: system('linux'), read }), { loadavg: '0.10 0.20 0.30', ioAvg10: { some: 0.13, full: 0.04 }, memory });
  assert.deepEqual(files, ['/proc/pressure/io']);
  assert.equal(load({ system: system('linux'), read: missing }).ioAvg10, 'unavailable');
  assert.equal(load({ system: system('linux'), read: () => pressure.split('\n')[0] }).ioAvg10.full, 'unavailable');
});

test('swap uses Linux swap counters, macOS sysctl and Windows page-file usage', async () => {
  const expected = { totalBytes: 2048 * MiB, freeBytes: 1536 * MiB };
  const files = [];
  const commands = [];
  const read = file => { files.push(file); return 'SwapTotal: 2097152 kB\nSwapFree: 1572864 kB\n'; };
  const macRun = async (...args) => {
    commands.push(args);
    return { stdout: 'total = 2048.00M  used = 512.00M  free = 1536.00M  (encrypted)\n' };
  };
  const winRun = async (...args) => { commands.push(args); return { stdout: '2048 512\r\n' }; };
  assert.deepEqual(await swapUsage({ platform: 'linux', read }), expected);
  assert.deepEqual(await swapUsage({ platform: 'darwin', read, run: macRun }), expected);
  assert.deepEqual(await swapUsage({ platform: 'win32', read, run: winRun }), expected);
  assert.deepEqual(files, ['/proc/meminfo']);
  assert.deepEqual(commands[0].slice(0, 2), ['/usr/sbin/sysctl', ['-n', 'vm.swapusage']]);
  assert.match(commands[1][0], /\\System32\\WindowsPowerShell\\v1\.0\\powershell\.exe$/i);
  assert.match(commands[1][1].at(-1), /Get-CimInstance -ClassName Win32_PageFileUsage/);
});

test('missing counters report unavailable and zero allocated swap is a measurement', async () => {
  assert.equal(await swapUsage({ platform: 'linux', read: missing }), 'unavailable');
  assert.equal(await swapUsage({ platform: 'linux', read: () => 'MemTotal: 100 kB\n' }), 'unavailable');
  assert.equal(await swapUsage({ platform: 'win32', run: missing }), 'unavailable');
  assert.equal(await swapUsage({ platform: 'win32', run: async () => ({ stdout: '0 1' }) }), 'unavailable');
  assert.equal(await swapUsage({ platform: 'darwin', run: missing }), 'unavailable');
  assert.equal(await swapUsage({ platform: 'darwin', run: async () => ({ stdout: 'total = 1.00M' }) }), 'unavailable');
  assert.equal(await swapUsage({ platform: 'other' }), 'unavailable');
  assert.deepEqual(await swapUsage({ platform: 'win32', run: async () => ({ stdout: '0 0' }) }), { totalBytes: 0, freeBytes: 0 });
});

test('host pressure keeps available measurements when one counter is missing', async () => {
  const readSwap = async ({ platform }) => platform === 'win32' ? { totalBytes: 100, freeBytes: 25 } : 'unavailable';
  assert.deepEqual(await hostPressure({ system: system('win32'), readSwap }), { load1: 'unavailable', swap: 0.75 });
  assert.deepEqual(await hostPressure({ system: system('darwin'), readSwap }), { load1: 0.1, swap: 'unavailable' });
});

test('swap gate waits above 90% and reports the measurement or unavailable by name', async () => {
  const lowFree = { totalBytes: 100, freeBytes: 9 };
  const threshold = { totalBytes: 100, freeBytes: 10 };
  const samples = [lowFree, threshold];
  const waits = [];
  const wait = async delay => waits.push(delay);
  assert.deepEqual(await swapReady(undefined, { readSwap: async () => samples.shift(), wait }), { swap: threshold });
  assert.deepEqual(waits, [15000]);
  assert.deepEqual(await swapReady(undefined, { readSwap: async () => 'unavailable', wait }), { swap: 'unavailable' });
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(swapReady(controller.signal), { name: 'AbortError' });
});
