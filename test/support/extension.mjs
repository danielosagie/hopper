import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { swapReady } from '../../src/timing.mjs';

const extension = fileURLToPath(new URL('../../extension', import.meta.url));

export async function launchExtension({ speculation = false, headed = false, developerMode = false } = {}) {
  await swapReady();
  const profile = await mkdtemp(join(tmpdir(), 'fc-extension-'));
  let context;
  try {
    if (developerMode) {
      const defaults = join(profile, 'Default');
      await mkdir(defaults);
      await writeFile(join(defaults, 'Preferences'), JSON.stringify({ extensions: { ui: { developer_mode: true } } }));
    }
    context = await chromium.launchPersistentContext(profile, {
      channel: 'chromium', headless: !headed,
      args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`,
        '--disable-background-networking', ...(speculation ? [] : ['--disable-features=Prerender2,SpeculationRulesPrefetch'])],
    });
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
    const id = new URL(worker.url()).hostname;
    async function pair(port, token, { hosts = '127.0.0.1, fixture.invalid', fixtureRoot } = {}) {
      fixtureRoot ??= await realpath(new URL('../../fixtures', import.meta.url));
      const options = await context.newPage();
      try {
        await options.goto(`chrome-extension://${id}/pair.html`);
        await options.getByLabel('Service port').fill(String(port));
        await options.getByLabel('Pairing token').fill(token);
        await options.getByLabel('Approved hosts').fill(hosts);
        await options.getByLabel('Synthetic fixture folder').fill(fixtureRoot);
        await options.getByRole('button', { name: 'Pair' }).click();
        await options.waitForFunction(() => document.querySelector('[role=status]').textContent !== '');
        return await options.getByRole('status').textContent();
      } finally { await options.close(); }
    }
    return { context, worker, id, pair,
      browser: context.browser().version(),
      async close() {
        await context.close();
        await rm(profile, { recursive: true, force: true });
      },
    };
  } catch (error) {
    await context?.close();
    await rm(profile, { recursive: true, force: true });
    throw error;
  }
}

export async function testExtension(server, options) {
  const app = await launchExtension(options);
  try {
    const status = await app.pair(new URL(server.url).port, (await readFile(server.pairingTokenPath, 'utf8')).trim());
    if (status !== 'Paired.') throw Error(status);
    return app;
  } catch (error) {
    await app.close();
    throw error;
  }
}
