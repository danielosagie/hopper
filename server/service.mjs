import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { remember } from '../src/browser.mjs';
import { clock, measured } from '../src/timing.mjs';
import { createEngine, describeUrl, validateData } from './engine.mjs';
import { navigate, navigationGoal } from './navigation.mjs';
import { notFound } from './errors.mjs';

function disposition(result, safety, id) {
  const field = result.proof.find(field => field.asked !== undefined && !field.match);
  const missing = result.proof.find(field => field.required && field.asked === undefined);
  const reason = result.error ?? (!safety.verified ? 'Browser safety could not be verified' : null) ??
    result.gate ?? field?.reason ?? (result.needs.length ? 'Unanswered required field' : null) ??
    (!result.result?.suppliedComplete ? 'No fields proved' : null);
  const status = result.error || !safety.verified ? 'error' : result.gate ? 'gated' :
    field ? 'partial' : result.needs.length ? 'needs' : reason ? 'partial' : 'passed';
  return { status, failure: reason ? { runId: id, reason, kind: (field ?? missing)?.kind ?? null,
    field: (field ?? missing)?.label ?? null } : null };
}

export function createService({ directory, pool, store, ask, resolveEntry, admitNavigation, navigationDiagnostics, navigationReplay, sessionIdleMs = 300000 }) {
  const engine = createEngine({ pool, cache: store.cache, recipes: store.recipes, ask, resolveEntry });
  const sessions = new Map();

  async function open(url, kind, request) {
    const { host, url: normalized } = describeUrl(url);
    const id = randomUUID();
    const startedAt = new Date().toISOString();
    const start = clock();
    const session = await engine.open(normalized, { request, runId: id, onAcquire: () =>
      store.create({ id, host, kind, startedAt, url: normalized }) });
    const run = { id, host, session, start, sequence: 0, pending: Promise.resolve(), recipes: new Set() };
    try {
      const { view } = await engine.view(session, { refreshPage: false });
      run.fingerprint = view.fingerprint;
      await step(run, { phase: 'open', view, actions: [], diff: '', timing: view.timings.observeInfer });
      return { run, view };
    } catch (error) {
      await engine.close(session);
      throw error;
    }
  }

  async function step(run, entry) {
    const sequence = ++run.sequence;
    const actions = entry.actions ?? [];
    for (const action of actions) if (action.recipe) run.recipes.add(action.recipe.family);
    let screenshot = entry.phase === 'bind' ? run.screenshot : null;
    let screenshotError;
    if (!screenshot) {
      const capture = await measured(async () => {
        const bytes = await engine.capture(run.session);
        const path = `screenshots/${run.id}/${sequence}.png`;
        await mkdir(join(directory, 'screenshots', run.id), { recursive: true, mode: 0o700 });
        await writeFile(join(directory, path), bytes, { mode: 0o600 });
        return { path, url: `/v1/runs/${run.id}/screenshots/${sequence}` };
      });
      screenshotError = capture.error;
      if (capture.value) screenshot = { ...capture.value, timing: capture.timing };
    }
    run.screenshot = screenshot;
    store.step(run.id, sequence, { ...entry, screenshot, screenshotError, actions });
  }

  function save(run, status, trace, failure, result) {
    const timing = run.start();
    const timings = { ...run.session.timings, ...trace.timings, total: timing };
    const plan = trace.safety?.verified ? result?.plan : undefined;
    store.save(run.id, { host: run.host, fingerprint: run.fingerprint, status, totalMs: timing.ms,
      metadata: { failure, url: run.session.entry.url },
      trace: { navigation: run.session.navigation, gate: run.session.gate, ...trace, timings },
      plan, cacheHash: trace.safety?.verified ? result?.cache?.hash : undefined,
      recipeFamilies: trace.safety?.verified ? run.recipes : [],
      recipes: store.recipes,
    });
    const cached = plan && store.cache.forms.get(plan.hash);
    remember(store.cache, plan);
    if (cached) store.cache.forms.set(cached.hash, cached);
    return timings;
  }

  function touch(run) {
    clearTimeout(run.timer);
    run.timer = setTimeout(() => {
      remove(run).catch(() => {});
    }, sessionIdleMs);
    run.timer.unref();
  }

  function withSession(id, operation) {
    const run = sessions.get(id);
    if (!run) throw notFound('Session');
    clearTimeout(run.timer);
    const next = run.pending.then(() => operation(run));
    const current = run.pending = next.catch(() => {});
    return next.finally(() => {
      if (sessions.has(id) && run.pending === current) touch(run);
    });
  }

  async function safetyAndClose(run) {
    const audit = await measured(() => engine.audit(run.session));
    const close = await measured(() => engine.close(run.session));
    const safety = audit.value ?? { verified: false, error: audit.error };
    if (close.error) Object.assign(safety, { verified: false, closeError: close.error });
    return { safety, audit: audit.timing, close: close.timing };
  }

  async function remove(run) {
    clearTimeout(run.timer);
    sessions.delete(run.id);
    await run.pending;
    const { safety, audit, close } = await safetyAndClose(run);
    save(run, safety.verified ? 'closed' : 'error', { safety, timings: { audit, close } },
      safety.verified ? null : { runId: run.id, reason: 'Browser safety could not be verified', kind: null });
  }

  return {
    async navigate(url, goal, data = {}, request) {
      const site = describeUrl(url);
      const plan = navigationGoal(goal, data);
      const id = randomUUID();
      const startedAt = new Date().toISOString();
      const lease = await pool.acquire({ ...request, url: site.url });
      let result;
      let audit;
      try {
        store.create({ id, host: site.host, kind: 'navigate', startedAt, url: site.url });
        await lease.target.startNavigation({ resolve: resolveEntry, admit: admitNavigation });
        result = await navigate({ target: lease.target, url: site.url, goal, data, plan, store, ask,
          diagnostics: navigationDiagnostics, replay: navigationReplay?.() });
        audit = await lease.target.navigationAudit();
      } finally {
        await lease.release();
      }
      const { edges, terminal, ...trace } = result;
      const reason = trace.error ?? trace.gate ?? (!audit.verified ? 'Browser safety could not be verified' : null);
      const status = trace.reached && audit.verified ? 'passed' : trace.gate ? 'gated' : 'error';
      const failure = reason ? { runId: id, reason, kind: null } : null;
      const steps = trace.pages.map((page, index) => {
        const action = trace.path[index];
        return { phase: 'navigate', view: page.view,
          actions: action ? [{ ...action.action, source: action.source }] : [],
          timing: page.compile ?? page.load, tokens: page.tokens };
      });
      const response = { runId: id, status, ...trace, safety: audit };
      store.save(id, { status, totalMs: trace.timings.total.ms,
        metadata: { url: site.url, goal, modelCalls: trace.modelCalls, map: trace.map, failure },
        trace: response, steps, edges: audit.verified ? edges : [], navigationGoal: plan.key,
        terminal: audit.verified ? terminal : null });
      return response;
    },
    async fill(url, data, mode, request) {
      validateData(data, mode);
      const { run } = await open(url, 'fill', request);
      let result;
      try {
        result = await engine.fill(run.session, data, { mode, onStep: entry => step(run, entry) });
      } catch (error) {
        result = { proof: [], needs: [], timings: {}, error: String(error) };
      }
      const { safety, audit, close } = await safetyAndClose(run);
      const { status, failure } = disposition(result, safety, run.id);
      const { proof, needs, error, sections, rounds, cache } = result;
      const timings = save(run, status, { proof, needs, error, sections, rounds, cache, safety,
        timings: { ...result.timings, audit, close } }, failure, result);
      return { runId: run.id, proof, needs, timings };
    },
    async session(url, request) {
      const { run, view } = await open(url, 'session', request);
      if (run.session.error) {
        const { safety, audit, close } = await safetyAndClose(run);
        const failure = { runId: run.id, reason: run.session.error, kind: null };
        save(run, 'error', { safety, error: run.session.error, timings: { audit, close } }, failure);
        return { sessionId: run.id, view };
      }
      try {
        save(run, 'open', { safety: await engine.audit(run.session) }, null);
      } catch (error) {
        await engine.close(run.session);
        throw error;
      }
      sessions.set(run.id, run);
      touch(run);
      return { sessionId: run.id, view };
    },
    view: id => withSession(id, async run => {
      const response = await engine.view(run.session);
      await step(run, { phase: 'view', ...response, actions: [], timing: response.view.timings.view });
      return response;
    }),
    act: (id, intents) => withSession(id, async run => {
      const { diff, receipts } = await engine.act(run.session, intents, entry => step(run, entry));
      save(run, 'open', { safety: await engine.audit(run.session) }, null);
      return { diff, receipts };
    }),
    async closeSession(id) {
      const run = sessions.get(id);
      if (!run) throw notFound('Session');
      await remove(run);
    },
    close: () => Promise.allSettled([...sessions.values()].map(remove)),
  };
}
