import { hopperEnv } from '../src/env.mjs';
import { execFileSync } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { playwrightBrowser } from '../server/browser-adapter.mjs';
import { listenBrowser } from './browser-rpc.mjs';
import { openEgress } from './network.mjs';

const nss = join(process.env.HOME, '.local/share/pki/nssdb');
await mkdir(nss, { recursive: true, mode: 0o700 });
execFileSync('certutil', ['-d', 'sql:' + nss, '-N', '--empty-password']);
execFileSync('certutil', ['-d', 'sql:' + nss, '-A', '-t', 'C,,', '-n', 'Hopper run CA', '-i', '/run/fc/ca.pem']);

const testFixtures = hopperEnv('HOPPER_HOSTED_FIXTURES') === '1';
const browser = await playwrightBrowser({ network: openEgress,
  args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] });
const stopBrowser = await listenBrowser('/run/fc-browser/browser.sock', browser, {
  limit: Number(hopperEnv('HOPPER_MAX_SESSIONS')) * 3,
  resolveEntry: testFixtures ? (await import('./offline.mjs')).resolveEntry : undefined,
});
const stop = () => stopBrowser().catch(error => { console.error(error.message); process.exitCode = 1; });
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
