import { chromium } from 'playwright';
import { Actor } from './act.mjs';
import { installFileProof } from './file-proof.mjs';
import { observe, accessibility, parents, textOf } from './observe.mjs';
import { infer } from './infer.mjs';
import { diff, emit } from './emit.mjs';
import { formHash, sections } from './locators.mjs';
import { fence, installClickFence } from './guard.mjs';
import { coverage, prove } from './prove.mjs';
import { clock, measured, pause, swapReady } from './timing.mjs';
import { bindingRequest } from './model.mjs';
import { bindingFields, compatible, validateBinding } from './bind.mjs';

export function launch() {
  return chromium.launch({ headless: true, handleSIGINT: false, handleSIGTERM: false, executablePath: process.env.FC_CHROMIUM,
    args: ['--disable-background-networking', '--disable-features=Prerender2,SpeculationRulesPrefetch'] });
}

async function loadPage(page, entry) {
  const publicApply = entry.family === 'workday' ? entry.url.replace(/\/$/, '') + '/apply' : entry.url;
  const response = await page.goto(publicApply, { waitUntil: entry.fixture ? 'load' : 'domcontentloaded', timeout: 14000 });
  const selector = entry.family === 'workday' ? '[data-automation-id="signInForm"],[data-automation-id="jobPostingHeader"],input[type=password]' :
    entry.id === 'custom-flatpickr' ? '.flatpickr-input' : entry.id === 'custom-select2' ? '.js-example-basic-single' :
    entry.id === 'custom-jqueryui' ? '#datepicker' : 'input:not([type=hidden]):not([type=search]),textarea,[contenteditable=true]';
  if (!entry.fixture) await page.locator(selector).first().waitFor({ state: 'attached', timeout: 5500 }).catch(() => {});
  if (!entry.fixture && entry.family === 'greenhouse') {
    await page.waitForFunction(() => {
      const field = document.querySelector('input.select__input, input[type=email]');
      return field && Object.keys(field).some(key => key.startsWith('__reactProps$'));
    }, null, { timeout: 2500 }).catch(() => {});
  }
  if (!entry.fixture) await pause(250);
  return { url: page.url(), code: response?.status() };
}

async function gate(page, status, fields) {
  const info = await page.evaluate(() => ({
    title: document.title,
    sample: document.body?.innerText.trim().slice(0, 1200) ?? '',
    challenge: Boolean(document.querySelector('#challenge-stage,#challenge-form,iframe[src*="challenges.cloudflare.com"]')),
    password: [...document.querySelectorAll('input[type=password]')].some(el => el.getBoundingClientRect().height > 0),
  }));
  const text = info.title + ' ' + info.sample;
  const controls = fields.filter(field => field.visible);
  const account = info.password || /sign in to (?:apply|continue)|already have an account|candidate home|create an account to apply/i.test(text);
  if (account && !controls.some(c => c.kind === 'file' || /first name|last name|cover letter|phone/i.test(c.question))) {
    return 'account gate';
  }
  if (controls.length) return null;
  if (info.challenge || /verify (?:that )?you are human|checking your browser|just a moment|attention required.*cloudflare/i.test(text)) return 'human verification gate';
  return status?.code >= 400 ? 'HTTP ' + status.code : 'form unavailable';
}

function selectBindings(groups, whole, data, cache) {
  const bindings = new Map();
  const hits = [];
  for (const [index, group] of groups.entries()) {
    const stored = whole?.sections[index] ?? cache.sections.get(group.hash);
    const restored = stored?.bindings.map((binding, i) => validateBinding(group.fields[i], binding, data));
    const hit = restored?.length === group.fields.length && restored.every(Boolean);
    if (hit) hits.push({ name: group.name, hash: group.hash, source: stored.source, company: stored.company, fields: restored.length });
    for (const [i, field] of group.fields.entries()) {
      const binding = (hit ? restored[i] : undefined) ?? field.rule;
      if (binding) bindings.set(field.key, { binding, source: hit ? 'cache' : 'rule' });
    }
  }
  return { bindings, hits };
}

const expectedKey = (field, data) => {
  if (field.rule === 'skip' || field.rule?.['needs-answer']) return;
  const key = field.reference?.key;
  return key && compatible(field, key, data) ? key : undefined;
};

function proofInventory(fields, expected, bindings, data) {
  const covered = new Set(fields.map(field => field.reference).filter(Boolean));
  return fields.flatMap(field => {
    const bound = bindings.get(field.key)?.binding;
    const key = typeof bound === 'string' && bound !== 'skip' ? bound : expectedKey(field, data);
    if (!key && !field.required) return [];
    const node = field.backing ?? field.node;
    const kind = key === 'date' || node.attrs.type === 'date' ? 'date picker' :
      { file: 'file upload', dropdown: node.tag === 'select' && !field.backing ? 'native dropdown' : 'custom dropdown',
        choice: 'radio group', toggle: 'toggle', text: 'contenteditable' in node.attrs ? 'rich text' : 'text' }[field.kind];
    return [{ id: field.id, key, label: field.question, required: field.required, kind,
      nodes: field.choices.map(control => control.backing ?? control.node), group: field.kind === 'choice',
      choiceLabels: field.choices.map(control => control.label) }];
  }).concat(expected.filter(field => !covered.has(field) && field.nodes.length === 0));
}

export function emptyCache() {
  return { forms: new Map(), sections: new Map() };
}

export function remember(cache, plan) {
  if (!plan) return;
  for (const section of plan.sections) {
    if (section.bindings?.every(Boolean) && !cache.sections.has(section.hash)) cache.sections.set(section.hash, section);
  }
  if (plan.sections.every(section => section.bindings?.every(Boolean))) cache.forms.set(plan.hash, plan);
}

// Run the binder and proof against a compiled session without owning its browser lifecycle.
export async function fillCompiled({ entry, data, initial, controls, actor, refresh, receipt,
  cache, mode, ask, onBindings, onStep }) {
  let current = initial;
  const update = async () => {
    const snapshot = await refresh();
    controls = snapshot.controls;
    current = bindingFields(entry, controls, snapshot.nodes, data);
  };
  const processing = clock();
  const groups = sections(entry.family, initial.fields, data);
  const hash = formHash(entry.family, groups);
  const whole = cache.forms.get(hash);
  const { bindings, hits } = selectBindings(groups, whole, data, cache);
  receipt.cache = { whole: Boolean(whole), hash, sections: hits, candidates: groups.length,
    crossCompany: hits.some(hit => hit.company && hit.company !== entry.company) };
  const unresolved = initial.fields.filter(c => !bindings.has(c.key));
  if (unresolved.length && mode !== 'cache' && ask) {
    const request = bindingRequest(unresolved, data, compatible);
    receipt.bindingRequest = request;
    await swapReady();
    const response = await measured(() => ask(request.input, request.schema));
    const rejections = [];
    if (!response.error) {
      for (const field of unresolved) {
        const supplied = response.value.bindings[field.id];
        const binding = validateBinding(field, supplied, data);
        if (binding) bindings.set(field.key, { binding, source: 'model' });
        else rejections.push({ id: field.id, supplied });
      }
      for (const id of Object.keys(response.value.bindings)) {
        if (!unresolved.some(field => String(field.id) === id)) rejections.push({ id, reason: 'unknown field' });
      }
    }
    receipt.rounds.push({ timing: response.timing, ...response.value, error: response.error, rejections });
  }
  receipt.bindings = initial.fields.map(field => ({ id: field.id, question: field.question, required: field.required,
    expectedKey: expectedKey(field, data), ...bindings.get(field.key) }));
  if (onBindings) await onBindings(processing());
  const actionClock = clock();
  const attempted = new Set();
  for (let iteration = 0; iteration < 3; iteration++) {
    const pending = current.fields.filter(field => !attempted.has(field.key)).flatMap(field => {
      const binding = bindings.get(field.key) ?? (iteration && field.rule ? { binding: field.rule, source: 'rule' } : undefined);
      if (!binding || typeof binding.binding !== 'string' || binding.binding === 'skip') return [];
      bindings.set(field.key, binding);
      return [[field, binding.binding]];
    });
    if (!pending.length && iteration) break;
    for (const [field, key] of pending) {
      const before = controls;
      attempted.add(field.key);
      const action = await measured(() => actor.execute(field, key, data[key], controls));
      if (onStep) await update();
      const step = { id: field.id, key, ...action.value, error: action.error, timing: action.timing,
        picker: actor.pickers.get(field.id), diff: controls === before ? '' : diff(before, controls) };
      receipt.steps.push(step);
      if (onStep) await onStep(step, controls, field, data[key]);
    }
    await update();
  }

  const proof = await measured(() => {
    const inventory = proofInventory(current.fields, current.expected, bindings, data);
    const finalIds = new Set(inventory.map(field => field.id));
    const missing = proofInventory(initial.fields, initial.expected, bindings, data)
      .filter(field => field.id != null && !finalIds.has(field.id)).map(field => ({ ...field, nodes: [] }));
    const files = new Map(receipt.steps.filter(step => step.file).map(step => [step.id, step.file]));
    return prove(entry, [...inventory, ...missing].map(field => ({ ...field, file: files.get(field.id) })), data);
  });
  if (proof.error) throw Error(proof.error);
  const fields = receipt.fields = proof.value;
  const unanswered = fields.filter(field => field.required && field.asked === undefined);
  receipt.needs = unanswered.filter(field => /[\p{L}\p{N}]/u.test(field.label)).map(field => field.label);
  receipt.unlabeledRequired = unanswered.filter(field => !/[\p{L}\p{N}]/u.test(field.label)).map(field => field.id);
  const asked = fields.filter(field => field.asked !== undefined).length;
  const proven = fields.filter(field => field.match).length;
  receipt.result = { targets: fields.length, asked, proven, needs: receipt.needs.length,
    suppliedComplete: asked > 0 && asked === proven };
  receipt.timing.proof = proof.timing;
  receipt.timing.actionAndProof = actionClock();
  const process = processing();
  receipt.timing.pageToProven = { ms: +(receipt.timing.observeInfer.ms + process.ms).toFixed(2),
    start: receipt.timing.observeInfer.start, end: process.end };
  receipt.timing.modelMs = receipt.rounds.reduce((sum, round) => sum + round.timing.ms, 0);
  receipt.plan = { hash, sections: groups.map(group => ({
    name: group.name, hash: group.hash, source: entry.id, company: entry.company,
    bindings: group.fields.map(field => bindings.get(field.key)?.binding ?? null),
  })) };
}

export async function run(browser, entry, data, { mode, ask, tokenizer, reserveLoad,
  cache = emptyCache(), recipes = new Map() }) {
  await swapReady();
  const context = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: false });
  const network = await fence(context, entry);
  await context.addInitScript(installClickFence);
  await context.addInitScript(installFileProof);
  const page = await context.newPage();
  const sessions = new Map();
  const registry = new Map();
  const focus = ['greenhouse', 'lever', 'ashby'].includes(entry.family);
  const receipt = { entry: entry.id, url: entry.url, mode, at: new Date().toISOString(), rounds: [], steps: [], timing: {}, needs: [] };
  let observed;
  let controls;
  const refresh = async (listeners = false) => {
    observed = await observe(page, sessions, listeners);
    controls = infer(observed, registry, { focus });
    return controls;
  };
  const actor = new Actor(entry, recipes, refresh);
  actor.optionReads = network.reads;
  actor.data = data;
  const all = clock();
  let readyClock;
  try {
    receipt.load = await reserveLoad();
    const boot = await measured(() => loadPage(page, entry));
    receipt.timing.pageLoad = boot.timing;
    readyClock = clock();
    network.freeze();
    if (boot.error) throw Error(boot.error);
    receipt.navigation = boot.value;
    const compiled = await measured(() => refresh(true));
    receipt.timing.observeInfer = compiled.timing;
    if (compiled.error) throw Error(compiled.error);
    receipt.capture = observed.capture;
    const initial = bindingFields(entry, controls, observed.nodes, data);
    if (mode === 'probe') {
      receipt.widgetDom = controls.filter(control => ['file', 'dropdown', 'choice', 'toggle'].includes(control.kind) ||
        /location|type your response|^✱$/.test(control.label.toLowerCase())).map(({ id, label, node }) => ({
        id, label, ancestry: [...parents(node)].slice(0, 5).map(parent => ({
          tag: parent.tag, attrs: parent.attrs,
          children: parent.children.filter(child => child.visible && child.type === 1).slice(0, 8)
            .map(child => ({ tag: child.tag, class: child.attrs.class, value: textOf(child, 2).slice(0, 200) })),
        })),
      }));
    }
    receipt.gate = await gate(page, boot.value, initial.fields);
    receipt.view = emit(controls);
    const diagnostic = await measured(async () => {
      const [html, aria, ax] = await Promise.all([page.content(),
        page.locator('body').ariaSnapshot({ timeout: 4000 }).catch(() => undefined), accessibility(observed)]);
      return {
        tokens: { tokenizer: 'o200k_base', view: tokenizer.encode(receipt.view).length,
          html: tokenizer.encode(html).length, aria: aria === undefined ? null : tokenizer.encode(aria).length,
          htmlBytes: Buffer.byteLength(html), viewBytes: Buffer.byteLength(receipt.view) },
        coverage: coverage(initial.expected, controls, ax),
      };
    });
    receipt.timing.diagnostics = diagnostic.timing;
    if (diagnostic.error) receipt.diagnosticsError = diagnostic.error;
    else Object.assign(receipt, diagnostic.value);
    if (receipt.gate) return receipt;

    await fillCompiled({ entry, data, initial, controls, actor, receipt, cache, mode, ask,
      refresh: async () => ({ controls: await refresh(), nodes: observed.nodes }) });
  } catch (err) {
    receipt.error = String(err);
  } finally {
    if (readyClock) receipt.timing.wallAfterReady = readyClock();
    receipt.timing.total = all();
    const frames = await Promise.all(page.frames().map(frame => frame.evaluate(() => ({
      ...window.__fcGuard, fixtureCommitClicks: window.commitClicks ?? null,
    })).catch(() => ({ unreadable: true }))));
    await context.close();
    receipt.safety = { ...network.result(), frames,
      commitClicks: frames.reduce((sum, frame) => sum + (frame.commitClicks ?? 0) + (frame.fixtureCommitClicks ?? 0), 0),
      blockedFormSubmits: frames.reduce((sum, frame) => sum + (frame.submits ?? 0), 0) };
    receipt.safety.verified = frames.every(frame => !frame.unreadable && typeof frame.commitClicks === 'number') &&
      [receipt.safety.commitClicks, receipt.safety.submitEndpointRequests, receipt.safety.writesReleased,
        receipt.safety.frozenRequestsReleased].every(n => n === 0);
    if (!receipt.safety.verified) delete receipt.plan;
  }
  return receipt;
}
