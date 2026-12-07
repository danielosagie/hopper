import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '../sdk/index.mjs';
import { playwrightBrowser } from '../server/browser-adapter.mjs';
import { startServer } from '../server/index.mjs';

test('a grouped listing picker verifies the chosen path, dependent size and color chip', { timeout: 180000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'hopper-listing-'));
  const url = 'https://fixture.invalid/marketplace-listing';
  const html = await readFile(new URL('../fixtures/grouped-listing-offline.html', import.meta.url), 'utf8');
  let server;
  t.after(async () => {
    await server?.close();
    await rm(directory, { recursive: true, force: true });
  });
  server = await startServer({ directory, port: 0, migrate: false,
    browser: () => playwrightBrowser({ startupTimeout: 90000 }),
    resolveEntry: url => ({ url, html, family: 'public' }),
  });
  const api = createClient({ baseUrl: server.url, token: (await readFile(server.tokenPath, 'utf8')).trim() });
  const session = await api.session(url);
  const find = (view, label) => view.json.find(field => field.label === label && field.visible && field.kind === 'dropdown');
  assert.equal(find(session.initialView, 'Size'), undefined);

  const choose = async (field, value) => {
    const { receipts } = await session.act([{ op: 'choose', id: field.id, value }]);
    return receipts[0];
  };
  const category = find(session.initialView, 'Category');
  const ambiguous = await choose(category, 'Jeans');
  assert.notEqual(ambiguous.verified, true);
  assert.equal(find((await session.view()).view, 'Size'), undefined);

  const selected = await choose(category, 'Men > Bottoms > Jeans');
  assert.equal(selected.verified, true, JSON.stringify(selected));
  assert.equal(selected.onPage, 'MEN > Jeans');
  const size = find((await session.view()).view, 'Size');
  const selectedSize = await choose(size, 'W32');
  assert.equal(selectedSize.verified, true);
  assert.equal(selectedSize.onPage, 'W32');
  const brand = find((await session.view()).view, 'Brand');
  const selectedBrand = await choose(brand, "Levi's");
  assert.equal(selectedBrand.verified, true);
  assert.equal(selectedBrand.onPage, "Levi's");
  const color = find((await session.view()).view, 'Color');
  const selectedColor = await choose(color, 'Blue');
  assert.equal(selectedColor.verified, true);
  assert.equal(selectedColor.onPage, 'Blue');
  const flatCategory = await choose(category, 'Accessories > Hats');
  assert.equal(flatCategory.verified, true);
  assert.equal(flatCategory.onPage, 'Accessories > Hats');

  await session.close();
  assert.equal((await api.runs.get(session.id)).safety.writesReleased, 0);
});
