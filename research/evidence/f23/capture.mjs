import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const parkOnly = process.env.F23_PARK_ONLY === '1';
const folder = pathToFileURL(resolve(process.argv[2]) + '/');
mkdirSync(folder, { recursive: true, mode: 0o700 });
const receipt = new URL('walk.jsonl', folder);
const site = 'facebook_marketplace';
const origin = 'https://www.facebook.com';
const entry = origin + '/marketplace/create/item';
const runId = randomUUID();
const cases = [
  { category: "Women's clothing & shoes", condition: 'Used - Like New' },
  { category: "Men's clothing & shoes", condition: 'Used - Good' },
];
const transitions = [];
const selections = [];
const load = () => ({
  ioAvg10: Object.fromEntries([...readFileSync('/proc/pressure/io', 'utf8').matchAll(/(some|full) avg10=([0-9.]+)/g)]
    .map(([, kind, value]) => [kind, Number(value)])),
  loadAverage: readFileSync('/proc/loadavg', 'utf8').split(' ').slice(0, 3).map(Number),
});
const record = (row) => appendFileSync(receipt, JSON.stringify({ at: new Date().toISOString(), runId, ...row }) + '\n', { mode: 0o600 });
const powershell = '/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe';
const bridgeToken = '/mnt/c/Users/Katie/.ponder/bridge-token';
const guarded = new Set(['/browser/snapshot', '/browser/click', '/task/find-text']);
const routes = new Set(['/health', '/status', '/agent/session/status', '/agent/session/start',
  '/agent/session/end', '/agent/session/heartbeat', '/browser/job/start', '/browser/job/end', ...guarded]);
// Use one Windows process for the entire walk. The Windows side connects to
// its own loopback and accepts requests only from its parent over stdin.
const relayProgram = `
Add-Type -AssemblyName System.Net.Http
$handler = New-Object System.Net.Http.HttpClientHandler
$handler.UseProxy = $false
$handler.AllowAutoRedirect = $false
$handler.UseCookies = $false
$http = New-Object System.Net.Http.HttpClient($handler)
$http.Timeout = [TimeSpan]::FromSeconds(180)
[Console]::InputEncoding = [Text.Encoding]::UTF8
[Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)
[Console]::WriteLine('{"ready":true}')
while ($null -ne ($line = [Console]::ReadLine())) {
  $inputRequest = ConvertFrom-Json $line
  $response = $null
  $request = $null
  try {
    $method = [System.Net.Http.HttpMethod]::Get
    if ($null -ne $inputRequest.data) { $method = [System.Net.Http.HttpMethod]::Post }
    $request = New-Object Net.Http.HttpRequestMessage($method, ('http://127.0.0.1:7900' + $inputRequest.route))
    if ($inputRequest.token) { $request.Headers.TryAddWithoutValidation('Authorization', ('Bearer ' + $inputRequest.token)) | Out-Null }
    if ($inputRequest.session) { $request.Headers.TryAddWithoutValidation('x-anorha-agent-session', $inputRequest.session) | Out-Null }
    if ($null -ne $inputRequest.data) { $request.Content = New-Object Net.Http.StringContent($inputRequest.data, [Text.Encoding]::UTF8, 'application/json') }
    $response = $http.SendAsync($request).GetAwaiter().GetResult()
    $body = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
    [Console]::WriteLine((ConvertTo-Json -Compress @{id=$inputRequest.id;status=[int]$response.StatusCode;body=$body}))
  } catch {
    [Console]::WriteLine((ConvertTo-Json -Compress @{id=$inputRequest.id;error=$_.Exception.GetType().Name}))
  } finally {
    if ($response) { $response.Dispose() }
    if ($request) { $request.Dispose() }
  }
}
`;
let child, relay, relaySequence = 0;
const pending = new Map();
async function startRelay() {
  const started = performance.now();
  while (true) {
    child = spawn(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand',
      Buffer.from(relayProgram, 'utf16le').toString('base64')],
      { env: { ...process.env, WSL_INTEROP: '/run/WSL/1_interop' }, stdio: ['pipe', 'pipe', 'pipe'] });
    child.stdin.on('error', () => {});
    let vsock = false;
    child.stderr.setEncoding('utf8').on('data', text => { vsock ||= text.includes('UtilAcceptVsock'); });
    try {
      await new Promise((resolve, reject) => {
        const lines = createInterface({ input: child.stdout });
        lines.on('line', (line) => {
          let answer;
          try { answer = JSON.parse(line); } catch { return; }
          if (answer.ready) { resolve(); return; }
          pending.get(answer.id)?.resolve(answer);
        });
        child.once('error', reject);
        child.once('close', (code) => {
          const error = new Error(vsock ? 'UtilAcceptVsock 110' : 'Windows relay exited ' + code);
          reject(error);
          for (const request of pending.values()) request.reject(error);
          pending.clear();
        });
      });
      record({ event: 'relay-ready', ms: Math.round(performance.now() - started) });
      return;
    } catch (error) {
      if (!String(error).includes('UtilAcceptVsock 110') || performance.now() - started >= 180_000) throw error;
      record({ event: 'windows-launch-failed', route: 'persistent Windows relay', code: 'UtilAcceptVsock 110' });
    }
  }
}
async function call(route, data) {
  if (!routes.has(route)) throw new Error('Unlisted route ' + route);
  await (relay ??= startRelay());
  const id = ++relaySequence;
  const request = { id, route, ...(route === '/health' ? {} : { token: readFileSync(bridgeToken, 'utf8').trim() }),
    ...((guarded.has(route) || !parkOnly && route.startsWith('/browser/job/')) ? { session: runId } : {}), ...(data === undefined ? {} : { data: JSON.stringify(data) }) };
  const response = await new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    child.stdin.write(JSON.stringify(request) + '\n');
  }).finally(() => pending.delete(id));
  if (response.error) throw new Error(route + ' Windows relay HTTP error ' + response.error);
  let body;
  try { body = JSON.parse(response.body); } catch { body = {}; }
  record({ event: 'route', route, status: response.status, code: body.code ?? body.error?.code });
  return { status: response.status, body };
}
const requireOk = ({ status, body }, route) => {
  if (status !== 200) throw new Error(route + ' HTTP ' + status + ' ' + (body.code ?? body.error?.code ?? ''));
  return body;
};
const agent = { platformId: site };
const blocked = /\b(?:next|continue|proceed|publish|post|list|submit|send|save|delete|remove|discard|confirm|log\s*in|sign\s*in)\b/i;
const privateLabels = /@|\b\d{5}\b|messages?|account|notifications?|profile/i;
const listingFields = /\b(?:create|listing|photos?|videos?|title|price|category|condition|description|details|quantity|brand|sku|availability|stock|dialog|menu|location|hide|shipping|drafts?|next|publish|post)\b/i;
const states = new Map();
function safeEntry(input) {
  const output = {};
  for (const key of ['role','name','label','inputType','tag','hasPopup','regionKey','formAssociated',
    'submitsForm','customPickerOption','disabled','required','checked','selected','expanded','fileInput']) {
    const value = input[key];
    if (typeof value === 'boolean' || typeof value === 'string' && !privateLabels.test(value) && !value.includes('data-anorha-id')) output[key] = value;
  }
  if (input.options) output.options = input.options.map(({ label, value }) => ({ label, value }))
    .filter(({ label, value }) => !privateLabels.test(label) && !privateLabels.test(value));
  if (input.capturedControl) output.capturedControl = input.capturedControl;
  if (input.elementIdentity?.file) output.file = input.elementIdentity.file;
  if (/^#[\w-]+$/.test(input.selectorHint ?? '')) output.observedId = input.selectorHint.slice(1);
  if (input.structuralKey && !input.structuralKey.includes('data-anorha-id') && !privateLabels.test(input.structuralKey))
    output.structuralKey = input.structuralKey;
  return output;
}
async function snap(id, before) {
  const snapshot = requireOk(await call('/browser/snapshot', { agent, captureControls: true }), 'snapshot');
  const url = new URL(snapshot.url);
  if (url.origin !== origin || url.pathname !== '/marketplace/create/item') throw new Error('Owned tab left the item form');
  const entries = snapshot.entries ?? [];
  states.set(id, entries);
  const seen = new Set(before ? states.get(before).map(entry => JSON.stringify(safeEntry(entry))) : []);
  const controls = entries.filter(entry => !privateLabels.test(entry.name ?? '') && (
    listingFields.test(entry.name ?? '') || listingFields.test(entry.regionKey ?? '') || entry.customPickerOption || entry.fileInput || entry.role === 'option' ||
    before && !seen.has(JSON.stringify(safeEntry(entry))) && /^(?:button|option|menuitem|listbox|dialog|heading|radio|checkbox|combobox)$/i.test(entry.role)
  )).map(safeEntry);
  writeFileSync(new URL(id + '.json', folder), JSON.stringify({ id, before, url: origin + url.pathname,
    entryCount: entries.length, controls }, null, 2) + '\n', { mode: 0o600 });
  record({ event: 'state', id, before, entryCount: entries.length, savedControlCount: controls.length });
  return entries;
}
function exact(entries, name) {
  const matches = entries.filter(e => [e.name, e.label].some(s => String(s ?? '').trim().toLowerCase() === name.toLowerCase()) &&
    ['button','combobox','textbox','switch'].includes(e.role) && !e.disabled);
  return matches.length === 1 ? matches[0] : undefined;
}
const allowedPicks = new Map([
  ['category', { name: 'Category', picker: 'category' }],
  ['category-menu-1', { name: 'Category', picker: 'category' }],
  ...cases.flatMap(({ category, condition }, index) => [
    ['category-' + index + '-step-0', { name: category, picker: 'category-option' }],
    ['condition-menu-' + index, { name: 'Condition', picker: 'condition' }],
    ['condition-selected-' + index, { name: condition, picker: 'condition-option' }],
  ]),
]);
const dropdownRegion = 'div[role=dialog][aria-label="Dropdown menu"]';
async function click(target, from, to) {
  const allowed = allowedPicks.get(to);
  const name = String(target?.name ?? '').replace(/ Shipping available$/i, '');
  const categoryTrigger = allowed?.picker === 'category' && target?.role === 'combobox' &&
    target.regionKey?.includes('[aria-label="Marketplace"]') && /^Category(?:$| )/.test(name);
  const matchesName = [name, target?.label].includes(allowed?.name) || categoryTrigger;
  const matchesRole = allowed?.picker === 'category-option'
    ? target?.role === 'button' && target.regionKey === dropdownRegion
    : allowed?.picker === 'condition-option'
      ? target?.role === 'option'
      : target?.role === 'combobox' || target?.role === 'button';
  if (!allowed || !matchesName || !matchesRole || !target?.ref || target.disabled || target.href ||
      target.submitsForm || target.formAssociated && target.tag === 'button' ||
      blocked.test(target.name ?? '') || blocked.test(target.label ?? '')) {
    throw new Error('Refused a control outside the eight allowed picker clicks');
  }
  const reply = await call('/browser/click', { ref: target.ref, agent });
  record({ event: 'menu-control', role: target.role, name: target.name, region: target.regionKey,
    status: reply.status, rule: reply.body.mappingRule, code: reply.body.code ?? reply.body.error?.code });
  requireOk(reply, 'menu click');
  if (!['picker-option', 'disclosure', 'opened-picker-row'].includes(reply.body.mappingRule))
    throw new Error('Allowed picker click had no rule in the bridge receipt');
  transitions.push({ from, to, role: target.role, name: target.name, rule: reply.body.mappingRule });
}
const started = performance.now();
record({ event: 'start', load: load() });
let agentStarted = false, job, heartbeat, parkUrl;
try {
  const health = requireOk(await call('/health'), 'health');
  record({ event: 'browser', application: health.browser?.applicationName, extension: health.browser?.extensionVersion });
  const preflight = requireOk(await call('/status'), 'tray status');
  const expected = 'f934796cb68e617a5e05f809428535aed749312a';
  if (!preflight.tray?.commit?.startsWith(expected)) throw new Error('Unexpected tray commit ' + preflight.tray?.commit);
  if (requireOk(await call('/agent/session/status'), 'session status').active !== null) throw new Error('Another session owns the tray');
  if (parkOnly) {
    job = requireOk(await call('/browser/job/start', { url: entry, requireOwnedTab: true }), 'prepare owned job');
    writeFileSync(new URL('park-prep-lease.json', folder), JSON.stringify({jobId:job.jobId,workingTabId:job.workingTabId}) + '\n', { mode: 0o600 });
    const status = requireOk(await call('/status'), 'verify tab for parking');
    if (job.workingTabId !== status.tab?.id) throw new Error('Mismatched owned tab');
    parkUrl = entry;
  } else {
  const session = requireOk(await call('/agent/session/start', { runId, platform: site, capability: 'create_listing',
    mode: 'post', commitBudget: 0, stopAfterFields: true, prove: { formOpenLimit: 1, dryRunLimit: 0 } }), 'start guarded prove session');
  agentStarted = true;
  if (session.commits !== 0) throw new Error('The tray did not report a zero-commit session');
  heartbeat = setInterval(() => { void call('/agent/session/heartbeat', { runId }).catch(() => {}); }, 20_000);
  const jobStartTime = performance.now();
  record({ event: 'job-start-request', load: load() });
  try {
    job = requireOk(await call('/browser/job/start', { url: entry, requireOwnedTab: true }), 'start owned job');
  } finally {
    record({ event: 'job-start-finished', ms: Math.round(performance.now() - jobStartTime), load: load() });
  }
  writeFileSync(new URL('owned-job-local.json', folder), JSON.stringify({jobId:job.jobId,workingTabId:job.workingTabId}) + '\n', { mode: 0o600 });
  if (!job.jobId || !Number.isInteger(job.workingTabId)) throw new Error('The tray returned no owned browser job lease');
  const status = requireOk(await call('/status'), 'owned tab status');
  const url = new URL(status.tab?.url);
  if (status.tab?.id !== job.workingTabId) throw new Error('Tray status points to a different tab than the owned lease');
  if (url.origin !== origin) throw new Error('Owned tab has a different origin');
  if (url.origin + url.pathname !== entry) {
    parkUrl = entry;
    throw new Error('Owned tab starts at ' + url.pathname + '. Park it on the entry form for the next job.');
  }
  record({ event: 'owned-tab-verified' });

  let seen = 'initial';
  let entries = await snap(seen);
  const formStarted = performance.now();
  const category = entries => exact(entries, 'Category') ??
    entries.find(control => control.role === 'combobox' && control.regionKey?.includes('[aria-label="Marketplace"]') &&
      /^Category(?:$| )/.test(control.name));
  while (!category(entries) && performance.now() - formStarted < 60_000) {
    await delay(2_000);
    const id = 'ready-' + states.size;
    entries = await snap(id, seen);
    seen = id;
  }
  if (!category(entries)) throw new Error('The 60 s tray browser command budget elapsed before a unique Category control appeared');
  const options = (rows) => rows.filter(control => control.regionKey === dropdownRegion && control.role === 'button' &&
    !/^Header\b/.test(control.name) && !control.href && !control.submitsForm && !control.disabled);
  const details = (rows) => rows.find(control => control.role === 'button' && /^More details(?:$| )/.test(control.name));
  const fieldEvidence = (rows) => ({
    moreDetails: details(rows)?.expanded ?? null,
    fields: Object.fromEntries(['Availability', 'Brand', 'Quantity'].map(name =>
      [name, rows.filter(row => [row.name, row.label].some(label => label && new RegExp('^' + name + '(?:$| )', 'i').test(label))).map(safeEntry)])),
  });
  async function transition(target, id) {
    await click(target, seen, id);
    entries = await snap(id, seen);
    seen = id;
  }
  async function readBack(text, required = false) {
    const body = requireOk(await call('/task/find-text', { text }), 'find picker read-back');
    const found = (body.found ?? []).filter(row => row.exact && !privateLabels.test(row.selector) && !privateLabels.test(row.text));
    record({ event: 'picker-readback', text, found });
    if (required && !found.length) throw new Error('Picker read-back missing for ' + text);
  }
  for (const name of ['Title', 'Price', 'Description', 'Category', 'Condition']) await readBack(name);
  if (category(entries).expanded === true) throw new Error('The create form opened with its category picker already expanded');
  await transition(category(entries), 'category');
  const topLevel = options(entries).map(control => control.name);
  record({ event: 'categories-visible', count: topLevel.length, names: topLevel });

  for (const [index, values] of cases.entries()) {
    if (index > 0) await transition(category(entries), 'category-menu-' + index);
    const before = fieldEvidence(entries);
    const matches = options(entries).filter(row => row.name.replace(/ Shipping available$/i, '') === values.category);
    if (matches.length !== 1) throw new Error('Could not prove unique category row for ' + values.category);
    await transition(matches[0], 'category-' + index + '-step-0');
    const selected = fieldEvidence(entries);
    if (!entries.some(row => row.role === 'textbox' && row.name === 'SKU')) {
      throw new Error('The category picker did not expose SKU for ' + values.category);
    }
    const selection = { path: [values.category], before, selected, expanded: selected,
      openedDetails: before.moreDetails === false ? selected.moreDetails : null };
    selections.push(selection);
    record({ event: 'category-fields', ...selection });
    await readBack(values.category, true);
    await readBack('SKU');
    const trigger = exact(entries, 'Condition');
    if (!trigger) throw new Error('No unique Condition picker');
    await transition(trigger, 'condition-menu-' + index);
    const rows = entries.filter(row => row.role === 'option' && !row.disabled &&
      ['New', 'Used - Like New', 'Used - Good', 'Used - Fair'].includes(row.name));
    record({ event: 'condition-options', names: rows.map(row => row.name) });
    const condition = rows.filter(row => row.name === values.condition);
    if (condition.length !== 1) throw new Error('Could not prove unique condition row for ' + values.condition);
    await transition(condition[0], 'condition-selected-' + index);
    await readBack(values.condition, true);
  }
  if (transitions.length !== allowedPicks.size) throw new Error('Did not complete the eight picker clicks');
  }
} catch (error) {
  record({ event: 'blocked', error: String(error) });
  process.exitCode = 1;
} finally {
  clearInterval(heartbeat);
  if (job && Number.isInteger(job.workingTabId)) {
    try {
      const reply = await call('/browser/job/end', { jobId: job.jobId, workingTabId: job.workingTabId, ...(parkUrl ? { parkUrl } : {}) });
      record({ event: 'job-ended', status: reply.status, ok: reply.body.ok, parked: reply.body.parked, parkUrl: reply.body.parkUrl, code: reply.body.code ?? reply.body.error?.code });
      if (reply.body.ok !== true || reply.body.parked !== true) throw new Error('Tray did not confirm owned job teardown');
      requireOk(reply, 'finish owned job');
    } catch (error) {
      record({ event: 'job-cleanup-error', error: String(error) });
      process.exitCode = 1;
    }
  }
  if (agentStarted) {
    try {
      const session = requireOk(await call('/agent/session/end', { runId }), 'finish prove session');
      record({ event: 'session-ended', commitClicks: session.commits, actions: session.actions, writeRoutes: 0, failure: session.failure?.code });
      if (session.commits !== 0) process.exitCode = 1;
    } catch (error) {
      record({ event: 'session-cleanup-error', error: String(error) });
      process.exitCode = 1;
    }
  }
  child?.stdin.end();
  writeFileSync(new URL('bundle.json', folder), JSON.stringify({
    entry, states: [...states.keys()].map(id => JSON.parse(readFileSync(new URL(id + '.json', folder), 'utf8'))), transitions, selections,
  }, null, 2) + '\n', { mode: 0o600 });
  record({ event: 'end', ms: Math.round(performance.now() - started), load: load() });
}
