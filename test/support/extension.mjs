import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { swapReady } from '../../src/timing.mjs';

const extension = fileURLToPath(new URL('../../extension', import.meta.url));

export async function testExtension(server) {
  await swapReady();
  const profile = await mkdtemp(join(tmpdir(), 'fc-extension-'));
  let context;
  try {
    context = await chromium.launchPersistentContext(profile, {
      channel: 'chromium', headless: true,
      args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`,
        '--disable-background-networking', '--disable-features=Prerender2,SpeculationRulesPrefetch'],
    });
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
    const id = new URL(worker.url()).hostname;
    const options = await context.newPage();
    await options.goto(`chrome-extension://${id}/pair.html`);
    await options.getByLabel('Service port').fill(new URL(server.url).port);
    await options.getByLabel('Pairing token').fill((await readFile(server.pairingTokenPath, 'utf8')).trim());
    await options.getByRole('button', { name: 'Pair' }).click();
    await options.waitForFunction(() => document.querySelector('[role=status]').textContent !== '');
    const status = await options.getByRole('status').textContent();
    if (status !== 'Paired.') throw Error(status);
    await options.close();
    return { context, worker, id,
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
