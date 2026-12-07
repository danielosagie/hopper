import { randomUUID } from 'node:crypto';
import { Actor } from '../src/act.mjs';
import { bindingFields } from '../src/bind.mjs';
import { emptyCache, fillCompiled } from '../src/browser.mjs';
import { diff, emit } from '../src/emit.mjs';
import { compilePage } from '../src/page-view.mjs';
import { mcpDiff, mcpView } from '../src/mcp-view.mjs';
import { trackTargets } from '../src/mcp-targets.mjs';
import { infer } from '../src/infer.mjs';
import { fingerprint, sections } from '../src/locators.mjs';
import { clock, measured } from '../src/timing.mjs';
import { badRequest } from './errors.mjs';
import { fixtureUploads, validPostingFile } from './posting-files.mjs';
import { deepenView } from './mcp-deep.mjs';

export function describeUrl(url) {
  let parsed;
  try { parsed = new URL(url); } catch { throw badRequest('Provide an HTTP or HTTPS URL.'); }
  if (typeof url !== 'string' || !['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
    throw badRequest('Provide an HTTP or HTTPS URL without credentials.');
  }
  const host = parsed.hostname;
  const family = /(^|\.)greenhouse\.io$/.test(host) ? 'greenhouse' :
    /(^|\.)lever\.co$/.test(host) ? 'lever' : /(^|\.)ashbyhq\.com$/.test(host) ? 'ashby' : 'public';
  const company = parsed.searchParams.get('for') ?? parsed.pathname.split('/')[1] ?? host;
  return { id: family === 'public' ? host : family + '-' + company, family, company, host, url: parsed.href };
}

const inputs = new Set(['fill', 'choose', 'check', 'upload', 'date']);
const scalar = value => typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value);

export function validateData(data, mode, posting = false) {
  if (mode !== 'dry') throw badRequest('Set mode to "dry".');
  if (!data || typeof data !== 'object' || Array.isArray(data) || Object.values(data).some(value => !scalar(value) && value !== null)) {
    throw badRequest('Provide data as an object with string, number, boolean or null values.');
  }
  for (const key of ['resume', 'photo']) {
    if (data[key] != null && !(posting ? validPostingFile(data[key]) : fixtureUploads.has(data[key]))) throw badRequest('Select a synthetic fixture for ' + key + '.');
  }
}

export function validateIntents(intents, attached = false) {
  if (!Array.isArray(intents) || !intents.length || intents.length > 100 || intents.some(intent =>
    !intent || !inputs.has(intent.op) || !Number.isSafeInteger(intent.id) || intent.id < 1 ||
    (intent.op === 'check' ? typeof intent.value !== 'boolean' : !scalar(intent.value)) ||
    (intent.op === 'upload' && (!(attached ? validPostingFile(intent.value) : fixtureUploads.has(intent.value)) ||
      !['resume', 'photo'].includes(intent.key))))) {
    throw badRequest('Provide 1 to 100 typed intents with op, id and value. Uploads also need a resume or photo key.');
  }
}

function jsonView(session) {
  const { controls, shape, timings, gate } = session;
  return {
    fingerprint: shape.hash,
    text: emit(controls),
    json: controls.map(c => ({
      id: c.id, kind: c.kind, label: c.label, name: c.node.attrs.name, section: c.group, visible: c.visible,
      value: c.value, options: c.options, expanded: c.expanded, commit: c.commit,
    })),
    timings,
    gate,
  };
}

async function refresh(session, listeners = false) {
  const observed = await session.target.snapshot(listeners);
  if (session.target.browser && !listeners && session.observed) {
    const prior = new Map(session.observed.nodes.filter(node => node.events.length)
      .map(node => [node.frame + ':' + node.backend, node]));
    for (const node of observed.nodes) {
      const seen = prior.get(node.frame + ':' + node.backend);
      if (seen && seen.documentURL === node.documentURL) node.events = seen.events;
    }
  }
  session.observed = observed;
  if (observed.registry) session.registry = new Map(observed.registry);
  if (session.deep && session.deep.url === session.target.browser?.url()) {
    for (const node of observed.nodes) {
      const prior = session.deep.controls.get(node.frame + ':' + node.backend);
      if (prior) {
        const { events, ...metadata } = prior;
        Object.assign(node, metadata);
        node.events = [...new Set([...node.events, ...events])];
      }
    }
  }
  session.controls = infer(observed, session.registry, {
    focus: ['greenhouse', 'lever', 'ashby'].includes(session.entry.family),
  });
  if (session.target.browser) trackTargets(session);
  return { nodes: observed.nodes, controls: session.controls };
}

export function operation(field) {
  if (field.kind === 'dropdown' || field.kind === 'choice') return 'choose';
  if (field.kind === 'toggle') return 'check';
  if (field.kind === 'file') return 'upload';
  return field.node.attrs.type === 'date' || /flatpickr|hasDatepicker/.test(field.node.attrs.class ?? '') ? 'date' : 'fill';
}

async function gateFor(session, target) {
  const frames = await session.target.inspectGate();
  const { nodes } = session.observed;
  const visible = bindingFields(session.entry, session.controls, nodes, {}).fields.filter(field => field.visible);
  const text = frame => [frame.title, frame.text].filter(Boolean).join(' ');
  const password = target && target.node.frame
    ? nodes.some(node => node.frame === target.node.frame && node.visible && node.attrs.type === 'password')
    : frames.some(frame => frame.password);
  if (password ||
    frames.some(frame => /sign in to (?:apply|continue)|create an account to apply|candidate home/i.test(text(frame))) &&
      !visible.some(field => field.kind === 'file' || /first name|last name|cover letter|phone/i.test(field.question))) {
    return 'account gate';
  }
  if (!target && visible.length) return null;
  if (frames.some(frame => frame.challenge || /verify (?:that )?you are human|checking your browser|just a moment/i.test(text(frame)))) {
    return 'human verification gate';
  }
  if (session.navigation?.status >= 400) return 'HTTP ' + session.navigation.status;
  return target ? null : 'form unavailable';
}

// An adapter supplies a fenced browser target. None of the HTTP handlers use Playwright directly.
export function createEngine({ pool, cache = emptyCache(), recipes = new Map(), ask, resolveEntry = describeUrl }) {
  async function prepare(entry, target, runId, navigation, timings = {}, navigationError) {
    const session = { runId, entry, target, navigation, registry: new Map(), timings,
      controls: [], shape: { hash: null }, gate: null };
    session.actor = target.createActor?.(recipes) ?? new Actor(entry, recipes, async () => (await refresh(session)).controls);
    session.actor.optionReads = target.optionReads;
    session.actor.nativePickerClicks = target.nativePickerClicks;
    session.actor.recordValue = target.recordValue;
    session.actor.recordOptionQuery = target.recordOptionQuery;
    const compile = await measured(async () => {
      await refresh(session, true);
      const shape = fingerprint(entry.family, session.controls);
      if (shape.fields) session.shape = shape;
      session.gate = navigationError ? 'navigation failed' : await gateFor(session);
    });
    session.timings.observeInfer = compile.timing;
    session.error = navigationError ?? compile.error;
    if (session.error) session.gate ??= 'compile failed';
    return session;
  }

  async function open(url, { request = { method: 'engine', path: 'open' }, runId = randomUUID(), onAcquire, adapter = 'playwright', fixture, posting, postingFiles, admitDocument, admitEntry, readAttachedFile } = {}) {
    const site = describeUrl(url);
    const entry = fixture ? { ...site, approvalFixture: true } : { ...site, ...await resolveEntry(site.url) };
    if (postingFiles) entry.postingFiles = postingFiles;
    if (admitDocument && !entry.html) entry.admitDocument = admitDocument;
    const lease = await pool.acquire({ ...request, url: site.url }, adapter, { fixture, posting });
    if (lease.target.attached) entry.readAttachedFile = readAttachedFile;
    try {
      if (!lease.target.attached) await admitEntry?.(site.url);
      onAcquire?.();
    } catch (error) {
      await lease.release();
      throw error;
    }
    const navigation = await measured(async () => {
      if (!lease.target.browser) return lease.target.navigate(entry);
      await lease.target.startNavigation({ resolve: resolveEntry, admit: admitDocument });
      return lease.target.browser.goto(entry.url);
    });
    const session = await prepare(entry, lease.target, runId, navigation.value, { pageLoad: navigation.timing }, navigation.error);
    session.release = lease.release;
    return session;
  }

  return {
    open, prepare,
    observe: refresh,
    async view(session, { refreshPage = true, page = false } = {}) {
      const start = clock();
      if (refreshPage && !session.error) await refresh(session);
      const browser = session.target.browser;
      const deep = page?.deep && browser && session.observed && !session.error && await measured(async () => {
        await deepenView(session.observed);
        session.controls = infer(session.observed, session.registry, {
          focus: ['greenhouse', 'lever', 'ashby'].includes(session.entry.family),
        });
        trackTargets(session);
        const controls = new Map();
        for (const node of session.observed.nodes) {
          const { deepOptions, hoverOptions, delegatedClick, effect, events } = node;
          if (deepOptions?.length || hoverOptions?.length || delegatedClick || effect) {
            controls.set(node.frame + ':' + node.backend, { deepOptions, hoverOptions, delegatedClick, effect, events });
          }
        }
        session.deep = { url: browser.url(), controls };
      });
      const view = jsonView(session);
      let snapshotDiff;
      if (page && session.observed) {
        const url = browser?.url() ?? session.navigation?.url ?? session.entry.url;
        const { view: compiled } = compilePage(session.observed, url);
        const heading = compiled.heading && '# ' + compiled.heading;
        const shown = view.text === heading || view.text.startsWith(heading + '\n');
        Object.assign(view, { url, heading: compiled.heading, price: compiled.price,
          text: [shown ? undefined : heading, compiled.price && 'Price ' + compiled.price, view.text].filter(Boolean).join('\n') });
        if ((browser || session.target.attached && page.snapshot) && url !== 'about:blank') {
          const title = browser ? await browser.title() : compiled.title;
          const rich = mcpView(session.observed, session.controls, url, title, typeof page === 'object' ? page : undefined);
          Object.assign(view, { title, text: rich.text });
          if (page.snapshot && !page.focus) {
            const prior = session.lastSnapshot;
            if (!page.reset && prior?.detail === page.detail) snapshotDiff = mcpDiff(prior.view, rich, { snapshot: true });
            session.lastSnapshot = { detail: page.detail, view: rich };
          }
        }
      }
      if (refreshPage) view.timings = { ...view.timings, view: start() };
      if (deep) view.timings = { ...view.timings, deep: deep.timing };
      const changed = session.lastView ? diff(session.lastView, session.controls) : '';
      session.lastView = session.controls;
      return { view, diff: changed, snapshotDiff };
    },
    gate: gateFor,
    async act(session, intents, onStep, { changedView = false } = {}) {
      validateIntents(intents, Boolean(session.entry.readAttachedFile));
      const start = clock();
      if (!session.error) await refresh(session);
      const before = session.controls;
      const browser = changedView && session.target.browser;
      const compact = () => mcpView(session.observed, session.controls, browser.url(), '');
      const page = browser && session.observed && compact();
      const receipts = [];
      for (const intent of intents) {
        const prior = session.controls;
        const action = await measured(async () => {
          if (session.error) throw Error(session.gate ?? session.error);
          const { fields } = bindingFields(session.entry, prior, session.observed.nodes, {}, undefined, { targeted: true });
          const field = fields.find(field => field.id === intent.id || field.choices.some(choice => choice.id === intent.id));
          if (!field || operation(field) !== intent.op) throw Error('Intent does not match an available field');
          const gate = await gateFor(session, field);
          if (gate) throw Error(gate);
          const key = intent.op === 'date' ? 'date' : intent.op === 'upload' ? intent.key : field.reference?.key ?? 'value';
          return session.actor.execute(field, key, intent.value, prior);
        });
        if (!session.error) await refresh(session);
        const control = prior.find(control => control.id === intent.id);
        const receipt = { ...intent, ...action.value, label: control?.label, name: control?.node.attrs.name, error: action.error, timing: action.timing,
          ...(action.error && { verified: false }),
          diff: diff(prior, session.controls) };
        receipts.push(receipt);
        await onStep?.({ phase: 'act', view: jsonView(session), actions: [receipt], diff: receipt.diff, timing: receipt.timing });
      }
      return { diff: diff(before, session.controls), receipts, view: page ? compact().changed(page) : undefined, timing: start() };
    },
    async fill(session, data, { mode = 'dry', onStep, managed, previous, model = ask, explicitAnswer, questionDetails, inspectOptions, observeAnswerOptions } = {}) {
      validateData(data, mode, Boolean(session.entry.postingFiles));
      const start = clock();
      const result = { runId: session.runId, proof: [], needs: [], needDetails: [], timings: { ...session.timings }, sections: [],
        gate: session.gate, error: session.error, actions: [], rounds: [] };
      if (session.gate || session.error) {
        result.timings.fill = start();
        return result;
      }
      const { entry, controls, observed, actor } = session;
      actor.data = data;
      let initial = bindingFields(entry, controls, observed.nodes, data, explicitAnswer);
      if (observeAnswerOptions) {
        await observeAnswerOptions(initial.fields, actor);
        initial = bindingFields(entry, controls, observed.nodes, data, explicitAnswer);
      }
      result.sections = sections(entry.family, initial.fields, data).map(({ name, hash, fields }) => ({
        name, hash, fields: fields.map(({ id, kind, question, required }) => ({ id, kind, question, required })),
      }));
      const receipt = { steps: [], rounds: [], needs: [], timing: result.timings };
      const snapshot = () => jsonView(session);
      try {
        await fillCompiled({ entry, data, initial, controls, actor, receipt, cache, ask: model, mode, managed, previous, explicitAnswer, questionDetails, inspectOptions, observeAnswerOptions,
          refresh: () => refresh(session),
          onRepair: onStep && (repair => onStep({ phase: 'repair', view: snapshot(), repair, actions: [], diff: '', timing: repair.timing })),
          onBindings: onStep && (timing => onStep({ phase: 'bind', view: snapshot(), bindings: receipt.bindings,
            cache: receipt.cache, actions: [], diff: '', timing })),
          onStep: onStep && ((step, _controls, field, value) => {
            const action = { op: operation(field), ...step, kind: field.kind, asked: value };
            return onStep({ phase: 'act', view: snapshot(), actions: [action], diff: step.diff, timing: step.timing });
          }),
        });
        await onStep?.({ phase: 'prove', view: snapshot(), actions: [], diff: '', timing: receipt.timing.proof });
      } catch (error) {
        result.error = String(error);
      }
      result.proof = receipt.fields ?? [];
      result.needs = receipt.needs;
      result.needDetails = receipt.needDetails ?? [];
      result.bindings = receipt.bindings ?? [];
      result.actions = receipt.steps;
      result.rounds = receipt.rounds.map(({ timing, model, error, rejections, startupTiming, section }) => ({ timing, model, error, rejections, startupTiming, section }));
      result.plan = receipt.plan;
      result.managed = receipt.managed;
      result.cache = receipt.cache;
      result.result = receipt.result;
      result.timings.fill = start();
      return result;
    },
    capture: (session, options) => session.target.screenshot(options),
    audit: session => session.target.audit(),
    close: session => session.release(),
  };
}
