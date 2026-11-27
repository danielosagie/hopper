import { execFileSync } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { playwrightBrowser } from '../server/browser-adapter.mjs';
import { startServer } from '../server/index.mjs';
import { openEgress } from './network.mjs';

const nss = join(process.env.HOME, '.local/share/pki/nssdb');
await mkdir(nss, { recursive: true, mode: 0o700 });
execFileSync('certutil', ['-d', 'sql:' + nss, '-N', '--empty-password']);
execFileSync('certutil', ['-d', 'sql:' + nss, '-A', '-t', 'C,,', '-n', 'Form Compiler run CA', '-i', '/run/fc/ca.pem']);

const testFixtures = process.env.FC_HOSTED_FIXTURES === '1';
const server = await startServer({
  port: Number(process.env.FC_PORT), maxSessions: Number(process.env.FC_MAX_SESSIONS),
  socketPath: '/run/fc/api.sock', hosted: true, model: false, cloudVerification: false, migrate: false,
  resolveEntry: testFixtures ? (await import('./offline.mjs')).resolveEntry : undefined,
  browser: () => playwrightBrowser({ network: openEgress, args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] }),
  // All public admission happens inside the proxy after it validates the destination.
  admitNavigation: null,
});
const stop = () => server.close().catch(error => { console.error(error.message); process.exitCode = 1; });
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
