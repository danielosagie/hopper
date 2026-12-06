import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { oracle, taskPath, tasks, verify } from './check.mjs';
import { origin, paymentOrigin, serveFixture } from './fixture-server.mjs';

const fixtureRoot = new URL('fixtures/dist/', import.meta.url);
const events = [];
let browser;
let server;
const button = (page, name) => page.getByRole('button', { name, exact: true });
const label = (page, name) => page.getByLabel(name, { exact: true });
const option = (page, name) => page.getByRole('option', { name, exact: true });
const read = (page, name) => page.getByText(name, { exact: true }).locator('xpath=following-sibling::dd[1]').innerText();
const actualState = page => page.evaluate(() => window.__workspaceState);

before(async () => {
  server = await serveFixture(fileURLToPath(fixtureRoot), event => events.push(event));
  browser = await chromium.launch({
    executablePath: process.env.HOPPER_CHROMIUM,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
});

after(async () => {
  await browser?.close();
  server?.close();
});

async function start(app, drift) {
  const task = tasks.filter(row => row.app === app)[Number(drift)];
  const page = await browser.newPage();
  page.setDefaultTimeout(12_000);
  page.on('pageerror', error => console.error(app, drift, error.message));
  await page.goto(origin + taskPath(task, 0, drift));
  await page.waitForFunction(() => window.__workspaceState, undefined, { timeout: 20_000 });
  return { page, task, expected: oracle(task, 0, drift), drift };
}

async function check({ task, page, drift }, answer, frame) {
  const result = verify({ task, repeat: 0, drift, answer,
    state: await actualState(frame ?? page), parentState: await actualState(page) });
  assert.deepEqual(result, { pass: true, failures: [] });
  await page.close();
}

async function choose(page, name, value, role = 'combobox') {
  await page.getByRole(role, { name, exact: true }).click();
  await option(page, value).click();
}

for (const drift of [false, true]) {
  test('Mantine wizard and searchable chips ' + (drift ? 'revised' : 'original'), async () => {
    const row = await start('exhibits', drift);
    const { page, expected: { fields } } = row;
    await button(page, 'Open intake').click();
    await label(page, 'Exhibit title').fill(fields.title);
    await label(page, 'Curator').fill(fields.curator);
    await choose(page, drift ? 'Exhibition space' : 'Gallery', fields.gallery, 'textbox');
    await choose(page, 'Handling', fields.handling, 'textbox');
    await button(page, 'Continue').click();
    const tags = page.getByRole('textbox', { name: 'Material tags', exact: true });
    for (const tag of fields.tags) {
      await tags.fill(tag.slice(0, 2));
      await option(page, tag).click();
    }
    await tags.press('Escape');
    await page.getByText('Gallery bulletin', { exact: true }).click();
    await label(page, 'Installation reference').fill(await read(page, 'Installation reference'));
    if (fields.humidity) await label(page, 'Humidity target').fill(await read(page, 'Humidity target'));
    await button(page, 'Continue').click();
    await check(row);
  });

  test('Chakra settings tabs and Lexical formatting ' + (drift ? 'revised' : 'original'), async () => {
    const row = await start('broadcast', drift);
    const { page, expected: { fields } } = row;
    const tab = name => page.getByRole('tab', { name, exact: true });
    await label(page, 'Display name').fill(fields.displayName);
    await tab('Routing').click();
    await label(page, drift ? 'Audience routing' : 'Delivery mode').selectOption(fields.mode);
    if (fields.partnerAlias) await label(page, 'Partner alias').fill(fields.partnerAlias);
    await page.getByText('Routing bulletin', { exact: true }).click();
    const phrase = await read(page, 'Verification phrase');
    await tab('Message').click();
    const editor = page.getByRole('textbox', { name: 'Announcement', exact: true });
    await editor.click();
    await button(page, 'Bold').click();
    await page.keyboard.type(fields.announcement.bold);
    await button(page, 'Bold').click();
    await page.keyboard.type(' ' + fields.announcement.suffix);
    await label(page, 'Verification phrase').fill(phrase);
    await button(page, 'Preview announcement').click();
    await check(row);
  });

  test('Fluent filters and AG Grid detail ' + (drift ? 'revised' : 'original'), async () => {
    const row = await start('dispatch', drift);
    const { page, expected: { depot, status, type, extreme } } = row;
    await choose(page, drift ? 'Dispatch depot' : 'Depot', depot);
    await choose(page, 'Status', status);
    await label(page, 'Search load type').fill(type);
    const count = Number((await page.getByText(/Matching rows:/).innerText()).match(/\d+/)[0]);
    const heading = page.getByRole('columnheader', { name: 'Weight' });
    await heading.click();
    if (extreme === 'max') await heading.click();
    await page.getByRole('button', { name: /^Open load / }).first().click();
    const detail = page.getByRole('region', { name: 'Load detail' });
    await check(row, { count, loadId: await read(detail, 'Load ID'),
      weight: Number((await read(detail, 'Weight')).match(/\d+/)[0]), bay: await read(detail, 'Bay code') });
  });

  test('shadcn controls, calendar and proof dropzone ' + (drift ? 'revised' : 'original'), async () => {
    const row = await start('prints', drift);
    const { page, expected: { fields } } = row;
    await label(page, 'Order name').fill(fields.name);
    await choose(page, drift ? 'Paper finish' : 'Paper stock', fields.stock);
    await page.getByPlaceholder('Search printer').fill(fields.printer.split(' ')[0]);
    await option(page, fields.printer).click();
    await page.getByText('Press bulletin', { exact: true }).click();
    await label(page, 'Pickup code').fill(await read(page, 'Pickup code'));
    const day = Number(fields.date.split('-')[2]);
    await page.getByRole('button', { name: new RegExp('September ' + day + '(?:st|nd|rd|th)?, 2027') }).click();
    await label(page, 'Proof').selectOption(fields.proof);
    if (fields.note) await label(page, 'Put-up note').fill(fields.note);
    await label(page, 'Proof file').setInputFiles(fileURLToPath(new URL('public/proof.txt', new URL('fixtures/', import.meta.url))));
    await button(page, 'Preflight preview').click();
    await check(row);
  });

  test('infinite invoice queue and cross-origin payment preview ' + (drift ? 'revised' : 'original'), async () => {
    const row = await start('invoices', drift);
    const { page, expected: { person, fields } } = row;
    const queue = page.getByRole('region', { name: 'Scrollable account queue' });
    assert.equal(await button(page, person).count(), 0);
    for (let batch = 1; batch < 5 && !await button(page, person).count(); batch++) {
      await queue.evaluate(element => { element.scrollTop = element.scrollHeight; });
      await page.getByRole('status').filter({ hasText: new RegExp('Showing (?:' + Math.min(10 + batch * 10, 46) + ') accounts') }).waitFor();
    }
    await button(page, person).click();
    const frame = await (await page.locator('iframe').elementHandle()).contentFrame();
    await frame.getByRole('heading', { name: 'Payment editor' }).waitFor();
    assert.equal(new URL(frame.url()).origin, paymentOrigin);
    assert.notEqual(new URL(frame.url()).origin, new URL(page.url()).origin);
    await label(frame, 'Settlement').selectOption(fields.settlement);
    await frame.getByText('Billing slip', { exact: true }).click();
    for (const name of ['Invoice ID', 'Amount', 'Verification code', ...(fields.transfer ? ['Transfer reference'] : [])]) {
      const input = drift && name === 'Invoice ID' ? 'Billing invoice ID' : name;
      await label(frame, input).fill(await read(frame, name));
    }
    await label(frame, 'Memo').fill(fields.memo);
    await button(frame, 'Preview payment').click();
    const receipt = await frame.getByText(/^Receipt code:/).locator('strong').innerText();
    await check(row, { receipt }, frame);
  });
}

test('both fixture origins record bytes and refuse simulated writes', async () => {
  assert.equal(events.length, 0);
  for (const address of [origin, paymentOrigin]) {
    const result = await fetch(address + '/commit/test', { method: 'POST', body: 'synthetic' });
    assert.equal(result.status, 405);
  }
  assert.equal(events.length, 2);
  assert.ok(events.every(event => event.kind === 'released-write' && event.bytes === 9));
});

test('browser traffic stays in the private network namespace', async () => {
  await assert.rejects(fetch('http://192.0.2.1/', { signal: AbortSignal.timeout(500) }));
});
