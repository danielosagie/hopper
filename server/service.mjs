import { randomUUID } from 'node:crypto';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { planScope } from '../src/plan-state.mjs';
import { remember } from '../src/browser.mjs';
import { compilePage } from '../src/page-view.mjs';
import { clock, measured } from '../src/timing.mjs';
import { createEngine, describeUrl, validateData } from './engine.mjs';
import { navigate, navigationGate, navigationGoal } from './navigation.mjs';
import { createExtractor, extractionSchema } from './extraction.mjs';
import { perform, performSchema } from './perform.mjs';
import { verificationQueue } from './verification.mjs';
import { badRequest, notFound } from './errors.mjs';

function disposition(result, safety, id) {
  const field = result.proof.find(field => field.asked !== undefined && !field.match);
  const missing = result.proof.find(field => field.required && field.asked === undefined);
  const reason = result.error ?? (!safety.verified ? 'Browser safety could not be verified' : null) ??
    result.gate ?? field?.reason ?? result.managed?.repairs.find(repair => repair.status === 'broken')?.error ?? (result.needs.length ? 'Unanswered required field' : null) ??
    (!result.result?.suppliedComplete ? 'No fields proved' : null);
  const status = result.error || !safety.verified ? 'error' : result.gate ? 'gated' :
    field || result.managed?.repairs.some(repair => repair.status === 'broken') ? 'partial' : result.needs.length ? 'needs' : reason ? 'partial' : 'passed';
  return { status, failure: reason ? { runId: id, reason, kind: (field ?? missing)?.kind ?? null,
    field: (field ?? missing)?.label ?? null } : null };
}

export function createService({ directory, pool, store, traces, ask, verify, resolveEntry, admitNavigation, navigationDiagnostics,
  navigationReplay, sampleExtraction, sessionIdleMs = 300000 }) {
  const engine = createEngine({ pool, cache: store.cache, recipes: store.recipes, ask, resolveEntry });
  const extractPage = createExtractor(store, ask);
  const checks = verificationQueue(store, verify);
  const sessions = new Map();
  const closingSessions = new Set();

  async function open(url, kind, request, adapter = 'playwright') {
    if (adapter !== 'playwright' && adapter !== 'extension') throw badRequest('Set adapter to playwright or extension.');
    const { host, url: normalized } = describeUrl(url);
    const id = randomUUID();
    const startedAt = new Date().toISOString();
    const start = clock();
    let started;
    const session = await engine.open(normalized, { request, runId: id, adapter, onAcquire: () => {
      started = traces.append({ create: { id, host, kind, startedAt, url: normalized } });
      started.catch(() => {});
    } });
    const run = { id, host, session, start, started, adapter, sequence: 0, steps: [], failedImages: [],
      pending: Promise.resolve(), recipes: new Set() };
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
    run.steps.push([run.id, sequence, { ...entry, actions }]);
    if (actions.some(action => action.error || action.verified === false || action.ok === false)) {
      // Capture this state before the next action can change the document.
      run.failedImages.push([sequence, await measured(() => engine.capture(run.session))]);
    }
  }

  const images = new Map();
  async function attachImage(id, sequence, capture) {
    const written = capture.value ? await measured(async () => {
      const path = `screenshots/${id}/${sequence}.jpg`;
      await mkdir(join(directory, 'screenshots', id), { recursive: true, mode: 0o700 });
      await writeFile(join(directory, path + '.tmp'), capture.value, { mode: 0o600 });
      await rename(join(directory, path + '.tmp'), join(directory, path));
      return { path, url: `/v1/runs/${id}/screenshots/${sequence}`, timing: capture.timing };
    }) : {};
    await traces.append({ image: { id, sequence, screenshot: written.value, screenshotError: capture.error ?? written.error } });
  }

  function queueImages(run, captures) {
    const prior = images.get(run.id);
    const pending = (async () => {
      if (prior) await prior.catch(() => {});
      await Promise.all(captures.map(([sequence, capture]) => attachImage(run.id, sequence, capture)));
    })();
    images.set(run.id, pending);
    pending.finally(() => { if (images.get(run.id) === pending) images.delete(run.id); }).catch(() => {});
  }

  async function save(run, status, trace, failure, result) {
    const timing = run.start();
    const timings = { ...run.session.timings, ...trace.timings, total: timing };
    const plan = trace.safety?.verified ? result?.plan : undefined;
    const recipeFamilies = trace.safety?.verified ? [...run.recipes] : [];
    const written = traces.append({ steps: run.steps, save: {
      id: run.id, host: run.host, fingerprint: run.fingerprint, status, totalMs: timing.ms,
      metadata: { failure, url: run.session.entry.url, adapter: run.adapter },
      trace: { navigation: run.session.navigation, gate: run.session.gate, ...trace, timings },
      plan, cacheHash: trace.safety?.verified ? result?.cache?.hash : undefined,
      recipeFamilies, recipes: recipeFamilies.map(family => [family, store.recipes.get(family)]).filter(([, recipe]) => recipe),
    } });
    await Promise.all([run.started, written]);
    run.steps = [];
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

  async function finish(run, persist) {
    const captures = run.failedImages.splice(0);
    if (!captures.some(([sequence]) => sequence === run.sequence)) {
      captures.push([run.sequence, await measured(() => engine.capture(run.session))]);
    }
    const audit = await measured(async () => {
      await engine.close(run.session);
      return engine.audit(run.session);
    });
    const safety = audit.value ?? { verified: false, error: audit.error };
    try {
      return await persist(safety, audit.timing);
    } finally {
      queueImages(run, captures);
    }
  }

  function remove(run) {
    clearTimeout(run.timer);
    sessions.delete(run.id);
    const closing = run.pending.then(() => finish(run, (safety, audit) =>
      save(run, safety.verified ? 'closed' : 'error', { safety, timings: { audit } },
        safety.verified ? null : { runId: run.id, reason: 'Browser safety could not be verified', kind: null })));
    closingSessions.add(closing);
    closing.finally(() => closingSessions.delete(closing)).catch(() => {});
    return closing;
  }

  return {
    async extract({ url, sessionId, schema }, request) {
      if ((url === undefined) === (sessionId === undefined) ||
          (sessionId !== undefined && (typeof sessionId !== 'string' || !sessionId))) {
        throw badRequest('Provide exactly one URL or sessionId.');
      }
      const plan = extractionSchema(schema);
      const timer = clock();
      const id = randomUUID();
      const startedAt = new Date().toISOString();
      function record(response, site, view) {
        const status = response.valid ? 'passed' : response.gate ? 'gated' : 'error';
        const result = { ...response, runId: id, status };
        const reason = response.error ?? response.gate ?? response.model?.error ??
          (!response.valid ? 'The extracted values do not satisfy the schema' : undefined);
        const failure = reason ? { runId: id, reason, kind: null } : null;
        const { kind: pageKind, ...trace } = result;
        store.create({ id, host: site.host, kind: 'extract', startedAt, url: site.url });
        store.save(id, { status, totalMs: response.timings.total.ms, trace: { ...trace, pageKind },
          metadata: { url: site.url, modelCalls: response.modelCalls, failure, sessionId },
          steps: view ? [{ phase: 'extract', view, timing: response.timings.extract,
            actions: response.proof.map(row => ({ op: 'extract', id: row.node.backendNodeId, onPage: row.text, verified: true })) }] : [] });
        return result;
      }
      if (sessionId !== undefined) return withSession(sessionId, async run => {
        const { session } = run;
        if (!session.error) await engine.observe(session);
        const location = session.navigation?.url ?? session.entry.url;
        const safety = await engine.audit(session);
        const gate = session.gate === 'form unavailable' ? undefined : session.gate;
        if (!safety.verified || session.error || gate) return record({ url: location, gate,
          error: session.error ?? (!safety.verified ? 'Browser safety could not be verified' : undefined),
          valid: false, data: null, proof: [], modelCalls: 0, safety, timings: { total: timer() } }, session.entry);
        const compiled = compilePage(session.observed, location);
        const result = await extractPage({ compiled, observed: session.observed, controls: session.controls }, plan);
        return record({ ...result, safety, timings: { ...result.timings, total: timer() } }, session.entry, compiled.view);
      });
      const site = describeUrl(url);
      const lease = await pool.acquire({ ...request, url: site.url }, 'navigation');
      const target = lease.target;
      try {
        await target.startNavigation({ resolve: resolveEntry, admit: admitNavigation });
        const load = await measured(() => target.readNavigation(site.url));
        const location = load.value?.url ?? site.url;
        const compiled = !load.error && await measured(async () => {
          const observed = await target.snapshot(false);
          const page = compilePage(observed, location);
          const gate = navigationGate(await target.inspectGate(), load.value.status, page.view.heading);
          return { compiled: page, observed, gate };
        });
        if (sampleExtraction && !compiled?.value?.gate && !load.error && !compiled?.error) await sampleExtraction(location, target);
        await lease.release();
        const safety = await target.navigationAudit();
        const gate = compiled?.value?.gate;
        const error = load.error ?? compiled?.error ?? (!safety.verified ? 'Browser safety could not be verified' : undefined);
        const result = error || gate ? { url: location, gate, error, valid: false, data: null, proof: [], modelCalls: 0 } :
          await extractPage(compiled.value, plan);
        const response = { ...result, safety, timings: { ...result.timings, load: load.timing, compile: compiled?.timing, total: timer() } };
        return record(response, site, compiled?.value?.compiled.view);
      } finally { await lease.release(); }
    },
    async perform({ url, goal, data = {}, stopAt, schema }, request) {
      if (stopAt !== 'submit') throw badRequest('Set stopAt to "submit".');
      validateData(data, 'dry');
      const site = describeUrl(url);
      const plan = navigationGoal(goal, data);
      const extraction = performSchema(schema, plan, goal);
      const id = randomUUID();
      const startedAt = new Date().toISOString();
      const lease = await pool.acquire({ ...request, url: site.url }, 'do');
      try {
        store.create({ id, host: site.host, kind: 'do', startedAt, url: site.url });
        await lease.target.startNavigation({ resolve: resolveEntry, admit: admitNavigation });
        const { response, steps, edges, terminal, plans } = await perform({ id, target: lease.target, engine, site, goal, plan, data,
          schema: extraction, extractPage, store, ask, diagnostics: navigationDiagnostics, replay: navigationReplay?.() });
        await lease.release();
        response.safety = await lease.target.navigationAudit();
        if (!response.safety.verified) {
          response.status = 'error';
          response.error ??= 'Browser safety could not be verified';
        }
        const reason = response.error ?? response.gate ?? response.needs[0]?.field ??
          response.proof.find(field => field.asked !== undefined && !field.match)?.reason;
        const failure = reason ? { runId: id, reason, kind: null } : null;
        const provedPlans = response.status === 'passed' ? plans : [];
        store.save(id, { host: site.host, status: response.status, totalMs: response.timings.total.ms,
          metadata: { url: site.url, goal, modelCalls: response.modelCalls, failure }, trace: response, steps,
          edges: response.safety.verified ? edges : [], navigationGoal: plan.key, terminal: response.safety.verified ? terminal : null,
          plans: provedPlans });
        for (const plan of provedPlans) {
          if (!store.cache.forms.has(plan.hash)) remember(store.cache, plan);
        }
        return response;
      } finally { await lease.release(); }
    },
    async navigate(url, goal, data = {}, request) {
      const site = describeUrl(url);
      const plan = navigationGoal(goal, data);
      const id = randomUUID();
      const startedAt = new Date().toISOString();
      const lease = await pool.acquire({ ...request, url: site.url }, 'navigation');
      let result;
      let audit;
      try {
        store.create({ id, host: site.host, kind: 'navigate', startedAt, url: site.url });
        await lease.target.startNavigation({ resolve: resolveEntry, admit: admitNavigation });
        result = await navigate({ target: lease.target, url: site.url, goal, plan, store, ask,
          diagnostics: navigationDiagnostics, replay: navigationReplay?.() });
      } finally {
        await lease.release();
      }
      audit = await lease.target.navigationAudit();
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
    async fill(url, data, mode, request, adapter) {
      validateData(data, mode);
      const { run } = await open(url, 'fill', request, adapter);
      const scope = planScope(url, data);
      const previous = store.latestPlan(scope);
      let result;
      try {
        result = await engine.fill(run.session, data, { mode, managed: true, previous, onStep: entry => step(run, entry) });
      } catch (error) {
        result = { proof: [], needs: [], timings: {}, error: String(error) };
      }
      const { proof, needs, error, sections, rounds, cache, managed } = result;
      const repairs = managed?.repairs ?? [];
      const timings = await finish(run, (safety, audit) => {
        const { status, failure } = disposition(result, safety, run.id);
        if (safety.verified && !error && run.fingerprint && managed) {
          store.commitPlan({ ...managed, scope, previous, host: run.host, fingerprint: run.fingerprint,
            runId: run.id, job: verify ? managed.job : undefined });
        }
        return save(run, status, { proof, needs, error, sections, rounds, cache, repairs, safety,
          timings: { ...result.timings, audit } }, failure, result);
      });
      return { runId: run.id, proof, needs, timings, cache, repairs };
    },
    async session(url, request, adapter) {
      const { run, view } = await open(url, 'session', request, adapter);
      if (run.session.error) {
        const failure = { runId: run.id, reason: run.session.error, kind: null };
        await finish(run, (safety, audit) => save(run, 'error', { safety, error: run.session.error, timings: { audit } }, failure));
        return { sessionId: run.id, view };
      }
      try {
        await save(run, 'open', { safety: await engine.audit(run.session) }, null);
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
      await traces.append({ steps: run.steps });
      run.steps = [];
      return response;
    }),
    act: (id, intents) => withSession(id, async run => {
      const { diff, receipts } = await engine.act(run.session, intents, entry => step(run, entry));
      await save(run, 'open', { safety: await engine.audit(run.session) }, null);
      if (run.failedImages.length) queueImages(run, run.failedImages.splice(0));
      return { diff, receipts };
    }),
    async closeSession(id) {
      const run = sessions.get(id);
      if (!run) throw notFound('Session');
      await remove(run);
    },
    afterFillResponse: checks.schedule,
    waitForVerification: checks.idle,
    waitForImages: id => images.get(id)?.catch(() => {}),
    close() {
      for (const run of sessions.values()) remove(run);
      return Promise.allSettled(closingSessions);
    },
    flushImages: () => Promise.allSettled(images.values()),
  };
}
