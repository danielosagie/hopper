import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fencedHeaders, optionRead, optionRecipe } from '../extension/browser-policy.js';
import { createClient } from '../sdk/index.mjs';
import { playwrightBrowser } from '../server/browser-adapter.mjs';
import { startServer } from '../server/index.mjs';
import { openStore } from '../server/store.mjs';
import { Actor } from '../src/act.mjs';
import { graphqlRead } from '../src/graphql-read.mjs';
import { infer } from '../src/infer.mjs';
import { graphqlRecipe } from '../src/page-recipes.mjs';

import { pause } from '../src/timing.mjs';

test('cloud bindings and the persisted verification prompt contain only profile keys and shapes', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'fc-prompt-'));
  const path = process.env.PATH;
  const release = join(directory, 'release');
  let app;
  t.after(async () => {
    process.env.PATH = path;
    await writeFile(release, '');
    await app?.close();
    await rm(directory, { recursive: true, force: true });
  });
  const old = openStore(directory, { migrate: false });
  old.close();
  const database = join(directory, 'runs.sqlite');
  const db = new DatabaseSync(database);
  const legacy = 'legacy-private-9643@example.com';
  db.prepare('INSERT INTO binding_checks VALUES (?, ?, ?)').run('legacy', 'obsolete', JSON.stringify({ input: legacy }));
  db.close();

  const cloudInput = join(directory, 'cloud-input');
  const stub = join(directory, 'claude');
  await writeFile(stub, [
    '#!/usr/bin/env node',
    'const fs = require("node:fs");',
    'const schema = JSON.parse(process.argv[process.argv.indexOf("--json-schema") + 1]);',
    'fs.writeFileSync(' + JSON.stringify(cloudInput) + ', fs.readFileSync(0));',
    'const timer = setInterval(() => {',
    '  if (!fs.existsSync(' + JSON.stringify(release) + ')) return;',
    '  clearInterval(timer);',
    '  const bindings = Object.fromEntries(Object.keys(schema.properties).map(id => [id, "website"]));',
    '  console.log(JSON.stringify({ modelUsage: { "claude-opus-5-5": {} }, structured_output: bindings }));',
    '}, 20);',
  ].join('\n'));
  await chmod(stub, 0o700);
  process.env.PATH = directory + ':' + path;

  const data = { company: 'Synthetic Org 4795', website: 'https://example.com/portfolio-3947', years: 718496,
    github: 'https://example.com/code-8641' };
  let fastInput;
  app = await startServer({ directory, port: 0, model: false, cloudVerification: true, migrate: false,
    ask: async (input, schema) => {
      fastInput = input;
      return { bindings: Object.fromEntries(Object.keys(schema.properties).map(id => [id, 'github'])) };
    },
    resolveEntry: () => ({ html: '<form><label>Where is your work? ' + data.company + '<input required></label></form>' }),
  });
  const client = createClient({ baseUrl: app.url, token: (await readFile(app.tokenPath, 'utf8')).trim() });
  const run = await client.fill('https://privacy.fixture.test/work', data);
  assert.equal(run.proof[0].match, true, JSON.stringify(run.proof));
  let cloud;
  const deadline = Date.now() + 5000;
  while (!cloud && Date.now() < deadline) {
    cloud = await readFile(cloudInput, 'utf8').catch(error => { if (error.code !== 'ENOENT') throw error; });
    if (!cloud) await pause(20);
  }
  const pending = new DatabaseSync(database, { readOnly: true });
  const stored = pending.prepare('SELECT payload FROM binding_checks').all();
  pending.close();
  assert.equal(stored.length, 1);
  for (const input of [fastInput, cloud, JSON.parse(stored[0].payload).input]) {
    assert.equal(typeof input, 'string');
    for (const value of Object.values(data)) assert.ok(!input.includes(String(value)), input);
    assert.match(input, /DATA \{"company":"string","website":"string","years":"number","github":"string"\}/);
    assert.match(input, /Where is your work/);
  }
  await writeFile(release, '');
  await app.service.waitForVerification();
  assert.equal((await client.sites.get('privacy.fixture.test')).states.corrected, 1);
  await app.close();
  app = undefined;
  assert.ok(!(await readFile(database)).includes(legacy));
});

test('post-write GraphQL uses the declared endpoint, document and exact page identifiers', () => {
  const pageUrl = 'https://jobs.ashbyhq.com/sandbox/11223344-1234-1234-1234-123456789abc/application';
  const [recipe] = graphqlRecipe(pageUrl);
  const request = { written: true, recipes: [recipe], url: recipe.url, pageUrl, resource: 'Fetch',
    headers: { 'content-type': 'application/json' } };
  const envelope = { query: recipe.query, operationName: recipe.operation, variables: recipe.variables };
  const parse = (body, options) => graphqlRead({ ...request, ...options, body: JSON.stringify(body) });
  const read = parse({ ...envelope, query: '# comment on the request\n' + envelope.query });
  assert.equal(read.read, true);
  assert.deepEqual(JSON.parse(read.postData), envelope);
  assert.equal(parse(envelope, { recipes: [] }).read, false);
  assert.equal(parse(envelope, { url: recipe.url + '&extra=1' }).read, false);
  assert.equal(parse([envelope]).read, false);
  assert.equal(parse({ ...envelope, variables: { ...recipe.variables, extra: { name: 'encoded' } } }).read, false);
  assert.equal(parse({ ...envelope, variables: { ...recipe.variables, jobPostingId: '11223344-1234-1234-1234-000000000000' } }).read, false);
  assert.equal(parse({ ...envelope, query: recipe.query.replace('$jobPostingId) {', '"inline payload") {') }).read, false);
  assert.equal(parse({ ...envelope, query: recipe.query.replace('id title', 'encodedAlias:id title') }).read, false);
  assert.equal(parse({ ...envelope, query: recipe.query.replace('id title', 'id @include(if: true) title') }).read, false);
});

test('location recipes require the exact page, one actor query and fixed metadata', () => {
  const recipe = optionRecipe('https://job-boards.greenhouse.io/sandbox/jobs/1234567890');
  assert.equal(optionRecipe('https://job-boards.greenhouse.io/sandbox'), undefined);
  assert.equal(optionRecipe('https://unapproved.greenhouse.io/sandbox/jobs/1234567890'), undefined);
  const query = 'San Francisco';
  const url = recipe.origin + recipe.path + '?' + new URLSearchParams({ ...recipe.fixed[0], text: query });
  const lookup = (url, queries = []) => optionRead({ method: 'GET', resource: 'XHR', url }, recipe, new Set(queries))?.allowed;
  assert.equal(lookup(url), false);
  assert.equal(lookup(url, [query]), true);
  for (const bad of [url + '&text=Portland', url + '&note=something', url + '&lang=fr',
    url.replace('layers=locality', 'layers=borough'), url.replace('api_key=ge-', 'api_key=altered-'),
    url.replace('San+Francisco', 'Seattle')]) assert.equal(lookup(bad, [query]), false, bad);
});

test('submit returns 403 before checking Host, authentication or the body', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'fc-denial-'));
  const app = await startServer({ directory, port: 0, model: false, migrate: false });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  const result = await new Promise((resolve, reject) => {
    const req = request(app.url + '/v1/submit', { method: 'POST', headers: { Host: 'foreign.fixture.test' } }, response => {
      response.resume();
      resolve(response.statusCode);
    });
    req.on('error', reject);
    req.end('{this is not JSON');
  });
  assert.equal(result, 403);
});

test('reporting directives are stripped in every comma-separated CSP policy', () => {
  const result = fencedHeaders([{ name: 'Content-Security-Policy', value:
    "default-src 'self'; report-uri /first, report-to second; img-src data:, report-uri /third" }], false);
  assert.doesNotMatch(result[0].value, /report-(?:to|uri)|first|second|third/);
  assert.match(result[0].value, /default-src 'self'.*,.*img-src data:/);
});

test('window capture stops labels and unnamed form-end icons before later window handlers', async t => {
  const browser = await playwrightBrowser();
  t.after(() => browser.close());
  const target = await browser.createTarget();
  try {
    await target.navigate({ url: 'https://fixture.invalid/f11-click', html: [
      '<style>#generated::before { content: "Place order"; }</style>',
      '<form><input aria-label="Email" type="email">',
      '<span id="reference">Submit the form</span>',
      '<button type="button" id="linked" aria-labelledby="reference">Display</button>',
      '<button type="button" id="picture"><img alt="Send" src="data:,"></button>',
      '<button type="button" id="vector"><svg><title>Publish</title></svg></button>',
      '<button type="button" id="generated"></button>',
      '<button type="button" id="icon"><svg><path d="M 0,0"></path></svg></button>',
      '</form><script>',
      'Event.prototype.preventDefault = Event.prototype.stopImmediatePropagation = () => {};',
      'window.seen = []; window.addEventListener("click", e => seen.push(e.target.id), true);',
      'for (const id of ["linked","picture","vector","generated","icon"]) document.getElementById(id).click();',
      'document.body.dataset.siteClicks = seen.length;',
      '</script>',
    ].join('\n') });
    const body = (await target.snapshot(false)).nodes.find(node => node.tag === 'body');
    assert.equal(body.attrs['data-site-clicks'], '0');
    const audit = await target.audit();
    assert.equal(audit.commitClicks, 5, JSON.stringify(audit.frames));
    assert.equal(audit.frames[0].blockedClicks, 5);
  } finally { await target.close(); }
});

test('the actor sees a main-world capture denial after isolated dispatch', async t => {
  const browser = await playwrightBrowser();
  t.after(() => browser.close());
  const target = await browser.createTarget();
  try {
    await target.navigate({ url: 'https://fixture.invalid/f11-world', html:
      '<button type=button id="answer" role=checkbox>Answer</button>' +
      '<script>const el=document.querySelector("button"); el.addEventListener("pointerdown", () => {});' +
      'Object.defineProperty(el, "innerText", {get(){return "Submit";}});</script>' });
    const controls = infer(await target.snapshot(false), new Map());
    const field = controls.find(control => control.kind === 'toggle');
    assert.ok(field && !field.commit);
    const actor = new Actor({ family: 'public' }, new Map(), async () => controls);
    await assert.rejects(() => actor.execute(field, 'value', true, controls), /Click refused by capture guard/);
  } finally { await target.close(); }
});

test('an owned React Select policy answer can be clicked while confirm controls stay blocked', async t => {
  const browser = await playwrightBrowser();
  t.after(() => browser.close());
  const target = await browser.createTarget();
  try {
    const answer = 'I acknowledge/confirm receipt of this policy.';
    await target.navigate({ url: 'https://fixture.invalid/f11-picker', html: `
      <form>
        <input aria-label="Please confirm your residence" role="combobox" class="select__input" aria-expanded="true" aria-controls="options">
        <div id="options" role="listbox">
          <div id="answer" class="select__option" role="option">${answer}</div>
          <div id="publish" class="select__option" role="option">Publish. ${answer}</div>
        </div>
        <div role="listbox" id="other"><div id="unowned" class="select__option" role="option">${answer}</div></div>
        <button id="confirmation" type="submit">${answer}</button>
      </form>
      <script>
        const seen = [];
        window.addEventListener('click', event => seen.push(event.target.id), true);
        for (const id of ['answer', 'publish', 'unowned', 'confirmation']) document.getElementById(id).click();
        document.body.dataset.siteClicks = seen.join(',');
      </script>` });
    const snapshot = await target.snapshot(false);
    assert.equal(snapshot.nodes.find(node => node.tag === 'body').attrs['data-site-clicks'], 'answer');
    const controls = infer(snapshot, new Map());
    assert.equal(controls.find(control => control.kind === 'dropdown').commit, false);
    assert.equal(controls.find(control => control.node.attrs.id === 'answer').commit, false);
    assert.equal(controls.find(control => control.node.attrs.id === 'publish').commit, true);
    assert.equal((await target.audit()).commitClicks, 3);
  } finally { await target.close(); }
});

test('fresh frames are fenced through CharacterData, Range, HTML, table and editing insertions', async t => {
  const browser = await playwrightBrowser();
  t.after(() => browser.close());
  const target = await browser.createTarget();
  function probeInsertions() {
    const results = {};
    function sample(name, insert, expectedHint = false) {
      const parent = document.createElement('div');
      document.body.append(parent);
      const index = window.length;
      const frame = document.createElement('iframe');
      insert(parent, frame);
      const child = window.frames[index] ?? parent.shadowRoot?.querySelector('iframe')?.contentWindow;
      const rel = (parent.shadowRoot ?? parent).querySelector('link')?.rel;
      results[name] = { attached: Boolean(child), webrtc: typeof child?.RTCPeerConnection, ws: typeof child?.WebSocket,
        hint: expectedHint ? rel : '' };
      parent.remove();
    }
    for (const name of ['after', 'before', 'replaceWith']) sample('text.' + name, (parent, frame) => {
      const anchor = document.createTextNode('text');
      parent.append(anchor);
      anchor[name](frame);
    });
    for (const name of ['insertNode', 'surroundContents']) sample('range.' + name, (parent, frame) => {
      parent.append('text');
      const range = new Range();
      range.selectNodeContents(parent);
      range[name](frame);
    });
    for (const [prop, tag] of [['caption', 'caption'], ['tHead', 'thead'], ['tFoot', 'tfoot']]) {
      sample('table.' + prop, (parent, frame) => {
        const table = document.createElement('table');
        const part = document.createElement(tag);
        if (tag === 'caption') part.append(frame);
        else part.insertRow().insertCell().append(frame);
        parent.append(table);
        table[prop] = part;
      });
    }
    const html = '<iframe></iframe><LINK rel="&#112;reconnect dns-prefetch" href="https://hint.fixture.invalid">';
    sample('Element.setHTMLUnsafe', parent => parent.setHTMLUnsafe(html), true);
    sample('ShadowRoot.setHTMLUnsafe', parent => parent.attachShadow({ mode: 'open' }).setHTMLUnsafe(html), true);
    sample('insertAdjacentHTML', parent => parent.insertAdjacentHTML('afterbegin', html), true);
    sample('innerHTML', parent => { parent.innerHTML = html; }, true);
    sample('outerHTML', parent => { parent.appendChild(document.createElement('span')).outerHTML = html; }, true);
    sample('editing insertHTML', parent => {
      parent.contentEditable = 'true';
      parent.focus();
      document.execCommand('insertHTML', false, html);
      // Chromium drops link elements while editing, so the connected frame is the assertion for this path.
    });
    document.body.dataset.results = JSON.stringify(results);
  }
  try {
    await target.navigate({ url: 'https://fixture.invalid/f11-insertions',
      html: '<!doctype html><body><script>(' + probeInsertions + ')();</script></body>' });
    const body = (await target.snapshot(false)).nodes.find(node => node.tag === 'body');
    const results = JSON.parse(body.attrs['data-results']);
    for (const [path, observed] of Object.entries(results)) {
      assert.deepEqual(observed, { attached: true, webrtc: 'undefined', ws: 'undefined', hint: '' }, path);
    }
    assert.equal(Object.keys(results).length, 14);
  } finally { await target.close(); }
});
