import { setTimeout as delay } from 'node:timers/promises';

export const motionBaselineMs = 230;
export const motionModes = Object.freeze({
  A: [], B: ['settle'], C: ['expect'], D: ['expect', 'chunk'], E: ['reflex'],
  F: ['watch'], 'C+E+F': ['expect', 'reflex', 'watch'],
});

const simple = new Set(['click', 'hover', 'move', 'drag', 'scroll', 'press']);
const reflexes = new Set(['catch-click', 'hover-click', 'track', 'drag']);
const tests = new Set(['visible', 'hidden', 'enabled', 'text', 'count']);
const label = value => typeof value === 'string' && value.length > 0 && value.length <= 180;
const point = value => Number.isFinite(value?.x) && Number.isFinite(value?.y);
const target = value => label(value) || point(value);
const interval = (value, fallback, max) => Number.isFinite(value) ? Math.max(50, Math.min(max, value)) : fallback;

function condition(rule) {
  if (!rule || !tests.has(rule.state) || !label(rule.target) ||
      (rule.state === 'count' && (!Number.isInteger(rule.min) || rule.min < 1 || rule.min > 500))) {
    throw Error('Provide a supported condition and a visible control label or text.');
  }
}

function validate(action, features) {
  if (simple.has(action?.op)) {
    if (['click', 'hover', 'move', 'drag'].includes(action.op) && !target(action.target)) throw Error('Provide an action target.');
    if (action.op === 'drag' && !target(action.to)) throw Error('Provide a drag destination.');
    if (action.op === 'scroll' && (!Number.isFinite(action.dy) || Math.abs(action.dy) > 3000)) throw Error('Provide a scroll distance up to 3000 pixels.');
    if (action.op === 'press' && !/^(?:Tab|Enter|Escape|Space|Arrow(?:Up|Down|Left|Right)|Home|End|PageDown|PageUp)$/.test(action.key)) {
      throw Error('Unsupported key.');
    }
    return;
  }
  if (action?.op === 'reflex' && features.includes('reflex') && reflexes.has(action.kind) && label(action.target)) {
    if (action.trigger !== undefined && !label(action.trigger)) throw Error('Provide a trigger label.');
    if (action.kind === 'hover-click' && !label(action.from)) throw Error('Provide the hover control label.');
    if (action.kind === 'drag' && !target(action.to)) throw Error('Provide a drag destination.');
    return;
  }
  throw Error('This mode does not support the action.');
}

function diff(before, after) {
  const key = row => typeof row === 'string' ? row : JSON.stringify([row.label, row.role, row.disabled, row.value]);
  const previous = new Set(before.controls.map(key));
  const next = new Set(after.controls.map(key));
  return {
    appeared: after.controls.filter(row => !previous.has(key(row))),
    disappeared: before.controls.filter(row => !next.has(key(row))),
    ...(before.text !== after.text && { text: after.text }),
  };
}

export async function settleMotion(adapter, calibration, signal) {
  const end = performance.now() + calibration.timeoutMs;
  const signals = { frame: [], dom: [], animations: [], network: [], pixels: [] };
  let prior;
  let seen;
  let stable = false;
  async function measure(signal, read) {
    const started = performance.now();
    try { return await read(); }
    finally { signals[signal].push(performance.now() - started); }
  }
  do {
    signal?.throwIfAborted();
    await measure('frame', () => adapter.frame());
    const dom = await measure('dom', () => adapter.mutations());
    const animations = await measure('animations', () => adapter.animations());
    const network = await measure('network', () => adapter.pending());
    seen = { dom, animations, network };
    if (dom.quietMs >= calibration.quietMs && animations === 0 && network === 0) {
      const pixels = await measure('pixels', () => adapter.pixels(dom.region));
      const revision = await measure('dom', () => adapter.mutations());
      const running = await measure('animations', () => adapter.animations());
      const pending = await measure('network', () => adapter.pending());
      const unchanged = revision.count === dom.count && running === 0 && pending === 0;
      stable = unchanged && pixels !== undefined && pixels === prior;
      if (stable) break;
      prior = unchanged ? pixels : undefined;
    } else prior = undefined;
  } while (performance.now() < end);
  return { ok: stable, signals, seen };
}

// The adapter owns input admission. The executor only accepts bounded, typed
// commands and never evaluates model-provided code or browser selectors.
export function motionExecutor(adapter, { mode, calibration } = {}) {
  const features = Object.hasOwn(motionModes, mode) && motionModes[mode];
  if (!features) throw Error('Unknown motion executor mode.');
  if (features.includes('settle') &&
      (!Number.isFinite(calibration?.quietMs) || !Number.isFinite(calibration?.timeoutMs))) {
    throw Error('Measure the settle windows before running mode B.');
  }
  let working = false;
  let previous;
  const enabled = feature => features.includes(feature);

  async function frameSearch(rule, maxMs, events = true) {
    const end = performance.now() + maxMs;
    let seen;
    do {
      seen = await adapter.condition(rule, Math.max(1, end - performance.now()), events);
      if (seen.pass) return { ok: true, seen };
    } while (performance.now() < end);
    return { ok: false, seen };
  }

  async function nextPoint(name, maxMs) {
    if (point(name)) return name;
    const result = await frameSearch({ state: 'enabled', target: name }, maxMs, false);
    if (!result.ok || !result.seen.point) throw Error('Target did not become actionable: ' + name);
    return result.seen.point;
  }

  async function ordinary(action) {
    let at = action.target;
    if (typeof at === 'string') {
      at = await adapter.point(at);
      if (!at) throw Error('No unique visible target: ' + action.target);
    }
    let to = action.to;
    if (typeof to === 'string') {
      to = await adapter.point(to);
      if (!to) throw Error('No unique visible destination: ' + action.to);
    }
    await adapter.input({ ...action, target: at, to });
  }

  async function atFrame(action, options) {
    if (action.op !== 'reflex') {
      const { target: at, to } = action;
      if (typeof at === 'string') {
        const seen = await adapter.condition({ state: 'enabled', target: at });
        if (!seen.pass || !seen.point) throw Error('Target was not actionable on the next frame: ' + at);
        await ordinary({ ...action, target: seen.point, to });
      } else {
        await adapter.frame();
        await ordinary(action);
      }
      return;
    }
    if (action.trigger) await adapter.input({ op: 'click', target: await nextPoint(action.trigger, 1200) });
    if (action.kind === 'hover-click') await adapter.input({ op: 'hover', target: await nextPoint(action.from, 1200) });
    const timeoutMs = interval(options.timeoutMs, 2500, 12000);
    const first = await nextPoint(action.target, timeoutMs);
    if (action.kind === 'track') {
      const end = performance.now() + interval(action.durationMs, 5000, 10000);
      await adapter.input({ op: 'move', target: first });
      do {
        const seen = await adapter.condition({ state: 'visible', target: action.target });
        if (!seen.point) break;
        await adapter.input({ op: 'move', target: seen.point });
      } while (performance.now() < end);
      return;
    }
    if (action.kind === 'drag') {
      const to = await nextPoint(action.to, timeoutMs);
      await adapter.input({ op: 'drag', target: first, to, paced: true,
        ...(typeof action.to === 'string' && { toLabel: action.to }) });
      return;
    }
    await adapter.input({ op: 'click', target: first });
  }

  function validateStep(step, chunk) {
    if (!step || typeof step !== 'object') throw Error('Provide an action step.');
    if (step.expect !== undefined) {
      if (!enabled('expect')) throw Error('This mode does not support expectations.');
      condition(step.expect);
    }
    if (step.guard !== undefined) {
      if (!chunk) throw Error('Guards belong inside an action chunk.');
      condition(step.guard);
    }
    if (step.action !== undefined) validate(step.action, features);
    if (step.watch !== undefined && (!enabled('watch') || !label(step.watch.target) ||
        !['appears', 'disappears'].includes(step.watch.event))) throw Error('Invalid watcher.');
    if (![step.action, step.expect, step.watch].some(Boolean)) throw Error('Provide an action, expectation or watcher.');
  }

  async function observe() {
    const state = await adapter.observe();
    previous = state;
    return { ...state, ...(enabled('watch') && { events: await adapter.drain() }) };
  }

  async function act(plan) {
    if (working) throw Error('An action is already running.');
    working = true;
    let outcome = { ok: true };
    let calibrationSample;
    let completed = 0;
    const before = previous;
    try {
      const chunk = Array.isArray(plan?.steps);
      const steps = chunk ? plan.steps : [plan];
      if (chunk && (!enabled('chunk') || !steps.length || steps.length > 6)) throw Error('Provide one to six guarded steps.');
      for (const step of steps) validateStep(step, chunk);
      for (const step of steps) {
        const maxMs = interval(step.timeoutMs, 2500, 12000);
        if (step.guard) {
          const result = await frameSearch(step.guard, maxMs);
          if (!result.ok) { outcome = { ...result, reason: 'guard' }; break; }
        }
        if (step.watch) await adapter.watch(step.watch);
        if (step.action) {
          if (enabled('settle')) await adapter.beginAction(step.action.target);
          if (chunk || step.action.op === 'reflex') await atFrame(step.action, step);
          else await ordinary(step.action);
        }
        if (step.expect) {
          const result = await frameSearch(step.expect, maxMs);
          if (!result.ok) { outcome = { ...result, reason: 'expectation' }; break; }
        }
        if (step.action && enabled('settle')) {
          calibrationSample = await settleMotion(adapter, calibration);
          if (!calibrationSample.ok) { outcome = { ok: false, reason: 'settle timeout', seen: calibrationSample.seen }; break; }
        } else if (step.action && !step.expect && !chunk && step.action.op !== 'reflex') {
          await delay(motionBaselineMs);
        }
        completed++;
      }
    } catch (error) {
      outcome = { ok: false, reason: error.message };
    }
    try {
      const view = await observe();
      return { ...outcome, completed, view, ...(before && { changed: diff(before, view) }),
        ...(calibrationSample && { signals: calibrationSample.signals }) };
    } finally {
      working = false;
    }
  }

  return { act, observe };
}
