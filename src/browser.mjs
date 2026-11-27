import { chromium } from 'playwright';
import { Actor, replayAction } from './act.mjs';
import { observe, accessibility } from './observe.mjs';
import { infer } from './infer.mjs';
import { diff, emit } from './emit.mjs';
import { fingerprint } from './locators.mjs';
import { fence, installClickFence } from './guard.mjs';
import { inventory, coverage, prove } from './prove.mjs';
import { clock, measured, pause, swapReady } from './timing.mjs';
import { prompt } from './model.mjs';

export function launch() {
  return chromium.launch({ headless: true, executablePath: process.env.FC_CHROMIUM,
    args: ['--disable-background-networking', '--disable-features=Prerender2,SpeculationRulesPrefetch'] });
}

const meaningful = controls => controls.some(c => ['text', 'file', 'dropdown'].includes(c.kind));
const totals = fields => ({ targets: fields.length, asked: fields.filter(f => f.asked !== undefined).length,
  proven: fields.filter(f => f.match).length, required: fields.filter(f => f.required).length,
  requiredUnanswered: fields.filter(f => f.required && !f.match).length });
const meaningfulText = text => String(text ?? '').trim();
const compact = fields => fields.map(row => [row.key, row.match, row.onPage ?? null]).filter(row => row[0]);

async function loadPage(page, entry) {
  const publicApply = entry.family === 'workday' ? entry.url.replace(/\/$/, '') + '/apply' : entry.url;
  const response = await page.goto(publicApply, { waitUntil: entry.fixture ? 'load' : 'domcontentloaded', timeout: 14000 });
  const selector = entry.family === 'workday' ? '[data-automation-id="signInForm"],[data-automation-id="jobPostingHeader"],input[type=password]' :
    entry.id === 'custom-flatpickr' ? '.flatpickr-input' : entry.id === 'custom-select2' ? '.js-example-basic-single' :
    entry.id === 'custom-jqueryui' ? '#datepicker' : 'input:not([type=hidden]):not([type=search]),textarea,[contenteditable=true]';
  if (!entry.fixture) await page.locator(selector).first().waitFor({ state: 'attached', timeout: 5500 }).catch(() => {});
  if (!entry.fixture) await pause(250);
  return { url: page.url(), code: response?.status() };
}

async function gate(page, entry, status, controls) {
  const info = await page.evaluate(() => {
    const body = document.body?.innerText ?? '';
    const visibleCaptcha = [...document.querySelectorAll('iframe,[data-sitekey]')].filter(el => {
      const rect = el.getBoundingClientRect();
      return rect.width > 80 && rect.height > 45 && /captcha|challenge/i.test(el.src || el.className || el.id);
    });
    return { title: document.title, sample: body.trim().slice(0, 480), captcha: visibleCaptcha.length > 0,
      password: [...document.querySelectorAll('input[type=password]')].some(el => el.getBoundingClientRect().height > 0) };
  });
  const text = info.title + ' ' + info.sample;
  if (info.captcha || /verify (?:that )?you are human|checking your browser|just a moment/i.test(text)) return 'captcha';
  if (info.password || entry.family === 'workday' && /sign in|create account|candidate home|already have an account/i.test(text)) return 'account gate';
  if (status?.code >= 400) return 'HTTP ' + status.code;
  if (entry.family === 'greenhouse' && !controls.some(c => /first name|last name|resume/i.test(c.label))) {
    return 'public entry did not expose an application form';
  }
  if (entry.family === 'workday' && !controls.some(c => /first name|last name|email address|resume/i.test(c.label))) {
    return 'public entry did not expose an application form';
  }
  if (!meaningful(controls) || /^(?:job not found|page not found)/i.test(info.title)) return 'form unavailable';
  return null;
}

export async function run(browser, entry, data, { mode, ask, tokenizer, findPlan, reserveLoad }) {
  await swapReady();
  const context = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: false });
  const network = await fence(context, entry);
  await context.addInitScript(installClickFence);
  const page = await context.newPage();
  const sessions = new Map();
  const registry = new Map();
  const listeners = new Map();
  const actor = new Actor(entry, data);
  const receipt = { entry: entry.id, mode, at: new Date().toISOString(), rounds: [], steps: [], timing: {} };
  let observed;
  let controls;
  let finalFields = [];
  let loaded;
  let pageToProven;
  const initial = async () => {
    observed = await observe(page, sessions);
    for (const node of observed.nodes) if (node.events.length) listeners.set(node.frame + ':' + node.backend, node.events);
    controls = infer(observed, registry, { focus: ['greenhouse', 'lever', 'ashby'].includes(entry.family) });
  };
  const refresh = async structural => {
    observed = await observe(page, sessions, structural);
    for (const node of observed.nodes) {
      const key = node.frame + ':' + node.backend;
      if (!structural && listeners.has(key)) node.events = listeners.get(key);
      if (structural && node.events.length) listeners.set(key, node.events);
    }
    controls = infer(observed, registry, { focus: ['greenhouse', 'lever', 'ashby'].includes(entry.family) });
  };
  const all = clock();
  try {
    await reserveLoad();
    const boot = await measured(() => loadPage(page, entry));
    receipt.timing.pageLoad = boot.timing;
    pageToProven = clock();
    network.freeze();
    if (boot.error) throw Error(boot.error);
    loaded = receipt.navigation = boot.value;
    const compiled = await measured(initial);
    receipt.timing.observeInfer = compiled.timing;
    if (compiled.error) throw Error(compiled.error);
    receipt.capture = observed.capture;
    receipt.fingerprint = fingerprint(entry.family, controls);
    receipt.gate = await gate(page, entry, loaded, controls);
    const modelView = emit(controls);
    receipt.view = modelView;
    const reference = inventory(entry, observed.nodes);
    const diagnostics = async () => {
      const diagnostic = await measured(async () => {
        const [html, aria, ax] = await Promise.all([page.content(),
          page.locator('body').ariaSnapshot({ timeout: 4000 }).catch(() => undefined), accessibility(observed)]);
        return {
          tokens: { tokenizer: 'o200k_base', view: tokenizer.encode(modelView).length, html: tokenizer.encode(html).length,
            aria: aria === undefined ? null : tokenizer.encode(aria).length,
            viewBytes: Buffer.byteLength(modelView), htmlBytes: Buffer.byteLength(html),
            ariaBytes: aria === undefined ? null : Buffer.byteLength(aria) },
          coverage: coverage(reference, controls, ax),
        };
      });
      receipt.timing.diagnostics = diagnostic.timing;
      if (diagnostic.error) receipt.diagnosticsError = diagnostic.error;
      else Object.assign(receipt, diagnostic.value);
    };
    // Diagnostics are sampled before writes. The model/fill clock below excludes this benchmark-only work.
    await diagnostics();
    const actionClock = clock();
    const execute = async (action, error) => {
      const before = controls;
      const result = error ? { error } : await measured(() => actor.act(action, controls));
      const observation = await measured(() => refresh(['open', 'choose', 'click', 'upload'].includes(action?.a)));
      const change = observation.error ? '' : diff(before, controls);
      receipt.steps.push({ action, ok: !result.error, error: result.error, timing: result.timing,
        diff: change, refresh: observation.timing, refreshError: observation.error });
      if (observation.error) throw Error(observation.error);
      return result.error ? `ID ${action?.id ?? '?'}: ${result.error}\n${change}` : change;
    };
    const fillSteps = [];
    const proofBlocks = [];
    const initialFields = reference.map(field => ({ ...field, nodes: [] }));
    const identity = field => (field.key ?? '') + '\n' + field.label;
    const proveNow = async () => {
      const independent = await measured(() => {
        const current = inventory(entry, observed.nodes);
        const have = new Set(current.map(identity));
        return prove(entry, [...current, ...initialFields.filter(field => !have.has(identity(field)))], data);
      });
      if (independent.error) throw Error(independent.error);
      finalFields = independent.value;
      receipt.proveTimings ??= [];
      receipt.proveTimings.push(independent.timing);
      proofBlocks.push(independent.timing);
    };
    if (!receipt.gate && mode === 'cache') {
      const plan = findPlan(receipt.fingerprint);
      receipt.cache = { hit: Boolean(plan), source: plan?.source, model: plan?.model,
        crossCompany: Boolean(plan && plan.source !== entry.id) };
      if (plan) for (const step of plan.steps) {
        let action;
        try { action = replayAction(step, controls); }
        catch (err) { await execute(undefined, String(err)); break; }
        const first = receipt.steps.length;
        await execute(action);
        fillSteps.push(receipt.steps[first]);
        if (!receipt.steps[first].ok) break;
      }
      await proveNow();
    } else if (!receipt.gate) {
      let view = modelView;
      for (let index = 0; index < 3; index++) {
        const progress = index ? JSON.stringify({ results: compact(finalFields),
          attempted: receipt.steps.map(s => [s.action?.a, s.action?.id, s.action?.key]) }) : '';
        const allowed = { keys: Object.keys(data), ids: controls.filter(control => !control.commit && control.kind !== 'link')
          .map(control => control.id) };
        const result = await measured(() => ask(prompt(entry, data, view, index, progress), allowed));
        receipt.rounds.push({ index: index + 1, ...result.value, error: result.error, timing: result.timing });
        if (result.error || !result.value.actions.length) break;
        const changes = [];
        for (const action of result.value.actions) {
          const first = receipt.steps.length;
          changes.push(await execute(action));
          fillSteps.push(receipt.steps[first]);
        }
        await proveNow();
        const stats = totals(finalFields);
        if (stats.asked > 0 && stats.asked === stats.proven) break;
        view = changes.filter(meaningfulText).join('\n');
        if (!view) break;
      }
      if (!finalFields.length) await proveNow();
    }
    receipt.timing.actionAndProof = actionClock();
    receipt.fields = finalFields;
    receipt.result = totals(finalFields);
    receipt.result.complete = receipt.result.asked > 0 && receipt.result.proven === receipt.result.asked &&
      receipt.result.requiredUnanswered === 0;
    receipt.result.suppliedComplete = receipt.result.asked > 0 && receipt.result.proven === receipt.result.asked;
    const timedWrites = fillSteps.flatMap(step => [step.timing, step.refresh]).filter(Boolean);
    const fill = [...timedWrites, ...proofBlocks];
    if (fill.length) receipt.timing.fill = { ms: +fill.reduce((sum, sample) => sum + sample.ms, 0).toFixed(2),
      start: fill[0].start, end: proofBlocks.at(-1)?.end ?? fill.at(-1).end };
    receipt.timing.modelMs = receipt.rounds.reduce((sum, round) => sum + round.timing.ms, 0);
    if (mode !== 'cache' && receipt.result.suppliedComplete && actor.steps.length) {
      receipt.plan = { source: entry.id, model: mode, fingerprint: receipt.fingerprint.hash, steps: actor.steps };
    }
  } catch (err) {
    receipt.error = String(err);
  } finally {
    if (pageToProven) receipt.timing.wallAfterReady = pageToProven();
    receipt.timing.total = all();
    if (receipt.timing.observeInfer && receipt.timing.actionAndProof) {
      receipt.timing.pageToProven = { ms: +(receipt.timing.observeInfer.ms + receipt.timing.actionAndProof.ms).toFixed(2),
        start: receipt.timing.observeInfer.start, end: receipt.timing.actionAndProof.end };
    }
    const frames = await Promise.all(page.frames().map(frame => frame.evaluate(() => ({
      ...window.__fcGuard, fixtureCommitClicks: window.commitClicks ?? null,
    })).catch(() => ({ unreadable: true }))));
    await context.close();
    receipt.safety = { ...network.result(), frames,
      commitClicks: frames.reduce((sum, frame) => sum + (frame.commitClicks ?? 0) + (frame.fixtureCommitClicks ?? 0), 0),
      formSubmitEvents: frames.reduce((sum, frame) => sum + (frame.submits ?? 0), 0),
      verified: frames.every(frame => !frame.unreadable) };
    receipt.safety.verified &&= [receipt.safety.commitClicks, receipt.safety.formSubmitEvents,
      receipt.safety.submitEndpointRequests, receipt.safety.writesReleased, receipt.safety.frozenRequestsReleased].every(n => n === 0);
    if (!receipt.safety.verified) delete receipt.plan;
  }
  return receipt;
}
