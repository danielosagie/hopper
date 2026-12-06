import { join } from 'node:path';
import { defaultDirectory } from '../server/config.mjs';
import { HttpError } from '../server/errors.mjs';
import { resolveF8 } from '../fixtures/f8/demo.mjs';
import { createBrowserShell } from './browser-shell.mjs';
import { browserShellAddress, serveBrowserShell } from './browser-shell-transport.mjs';
import { connect, modelOptions, openService } from './runtime.mjs';

const directory = await defaultDirectory();
let starting;
function runtime() {
  starting ??= openService({
    ...modelOptions({ 'no-model': true }),
    directory: join(directory, 'shell'), port: 0, migrate: false,
    resolveEntry: resolveF8,
    admitNavigation(url) {
      const target = new URL(url);
      if (target.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)) return { replay: true };
      throw new HttpError(403, 'offline_only', 'Open a loopback or bundled fixture URL.');
    },
  }).then(async service => ({ service, ...await connect(service.url, service.tokenPath) }));
  return starting;
}
const api = {
  see: async (...args) => (await runtime()).api.see(...args),
  interact: async (...args) => (await runtime()).api.interact(...args),
  close: async (...args) => (await runtime()).api.close(...args),
};
const shell = createBrowserShell(api, { singleStep: process.env.HOPPER_SHELL_SINGLE_STEP === '1' });
async function stop() {
  process.off('SIGTERM', stop);
  process.off('SIGINT', stop);
  try { await close(); }
  finally { await starting?.then(({ service }) => service.close()); }
}
const { path, token } = await browserShellAddress(directory);
const close = await serveBrowserShell(path, shell, { token, idleMs: 600_000, onIdle: stop });
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
