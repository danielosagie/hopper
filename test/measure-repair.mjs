import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { createClient } from '../sdk/index.mjs';
import { startServer } from '../server/index.mjs';
import { offline } from './support/offline.mjs';

const evidence = 'research/evidence/f7';
const directory = await mkdtemp(join(tmpdir(), 'fc-f7-repairs-'));
const modelUrl = process.argv[2];
const jqueryUrl = 'https://fixture.invalid/jqueryui';
const jquery = { url: jqueryUrl, data: { date: '2026-12-08' }, entry: { url: jqueryUrl, id: 'custom-jqueryui',
  family: 'custom', fixture: 'jqueryui', company: 'jqueryui',
  html: await readFile('fixtures/jqueryui-offline.html', 'utf8') } };
const [fb, posh, select2, flatpickr] = offline.map(item => ({ ...item, entry: { ...item.entry } }));
// Give both Facebook copies a local filename receipt. The source fixture has no file preview.
fb.entry.html += `<script>document.querySelector('[type=file]').addEventListener('change', event => {
  const filename = document.createElement('span');
  filename.textContent = event.target.files[0].name;
  event.target.after(filename);
});</script>`;
flatpickr.entry.family = 'public';
flatpickr.data = { ...flatpickr.data, website: 'https://example.com/portfolio' };
const copies = [
  [fb, 'Rename a label', html => html.replace('<label>Description<textarea', '<label>Describe it!<textarea')],
  [jquery, 'Move a field', html => html.replace('<input id="datepicker" class="hasDatepicker" required>',
    '<fieldset><input id="datepicker" class="hasDatepicker" required></fieldset>')],
  [flatpickr, 'Add a required question', html => html.replace('</body>',
    '<label>What site shows samples of your work?<input type="url" required></label></body>')],
  [select2, 'Change a dropdown family', html => html.replace(/<select[\s\S]*<\/script>/,
    '<select class="js-example-basic-single" aria-label="State"><option>Alaska</option><option>California</option><option>New York</option></select>')],
  [posh, 'Change a file input accept list', html => html.replace('id="img-file-input" type="file"',
    'id="img-file-input" type="file" accept="image/png"')],
];
const entries = new Map(copies.map(([item]) => [item.url, item.entry]));
const fixtureDir = join(evidence, 'repair-fixtures');
await mkdir(fixtureDir, { recursive: true });
const rows = [];
let app;
let browser;
try {
  app = await startServer({ directory, port: 0, maxSessions: 1, migrate: false, modelUrl, verify: null,
    resolveEntry: url => entries.get(url) });
  const token = (await readFile(app.tokenPath, 'utf8')).trim();
  const client = createClient({ baseUrl: app.url, token });
  for (const [item, change, edit] of copies) {
    const { entry, url, data } = item;
    const changed = edit(entry.html);
    assert.notEqual(changed, entry.html);
    await writeFile(join(fixtureDir, entry.fixture + '-original.html'), entry.html);
    await writeFile(join(fixtureDir, entry.fixture + '-changed.html'), changed);
    const first = await client.fill(url, data);
    const cold = await client.runs.get(first.runId);
    entries.set(url, { ...entry, html: changed });
    const replay = await client.fill(url, data);
    const repaired = await client.runs.get(replay.runId);
    rows.push({ fixture: entry.fixture, change, cold: summarize(cold), replay: summarize(repaired) });
    console.log(entry.fixture, change, cold.status, repaired.status, JSON.stringify(replay.repairs.map(({ status, error }) => ({ status, error }))));
  }
  const poshEntry = entries.get(posh.url);
  entries.set(posh.url, { ...poshEntry, html: poshEntry.html.replace('accept="image/png"', 'accept="image/jpeg"') });
  const failed = await client.fill(posh.url, posh.data);
  rows.push({ fixture: posh.entry.fixture, change: 'Refuse an incompatible file', replay: summarize(await client.runs.get(failed.runId)) });
  const site = await client.sites.get('fixture.invalid');
  await writeFile(join(evidence, 'repair.json'), JSON.stringify({ rows, site }, null, 2) + '\n');

  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1620 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(app.url + '/#sites/fixture.invalid');
  await page.getByLabel('Local bearer token').fill(token);
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  await page.getByRole('heading', { name: 'fixture.invalid', exact: true }).waitFor();
  await page.getByRole('heading', { name: 'Plan versions', exact: true }).first().waitFor();
  await page.getByRole('heading', { name: 'Repairs', exact: true }).first().waitFor();
  await page.getByText('Label changed', { exact: false }).first().waitFor();
  assert.deepEqual(errors, []);
  await page.screenshot({ path: join(evidence, 'dashboard.png') });
} finally {
  await browser?.close();
  await app?.close();
  await rm(directory, { recursive: true, force: true });
}

function summarize(run) {
  return { id: run.id, status: run.status, fingerprint: run.fingerprint, proof: run.proof, needs: run.needs,
    timings: run.timings, rounds: run.rounds, repairs: run.repairs, cache: run.cache, safety: run.safety };
}
