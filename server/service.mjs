import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { planScope } from '../src/plan-state.mjs';
import { remember } from '../src/browser.mjs';
import { compilePage } from '../src/page-view.mjs';
import { infer } from '../src/infer.mjs';
import { readUrl } from '../src/navigation-guard.mjs';
import { clock, measured } from '../src/timing.mjs';
import { createEngine, describeUrl, validateData } from './engine.mjs';
import { navigate, navigationGate, navigationGoal } from './navigation.mjs';
import { createExtractor, extractionSchema } from './extraction.mjs';
import { fillsGoal, finalControl, perform, performSchema } from './perform.mjs';
import { verificationQueue } from './verification.mjs';
import { discoverBoard } from './task-boards.mjs';
import { badRequest, notFound } from './errors.mjs';
import { approvals, commitIssue, commitProposal, hash, proposalRefusal, screenshotUrl } from './approvals.mjs';
import { readApprovedFile, stagePostingFiles } from './posting-files.mjs';
import { postingEndpoint } from './posting-browser.mjs';
import { interact } from './mcp-session.mjs';
import { requestTargetRepair } from './program-repair.mjs';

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

export function createService({ directory, pool, store, traces, ask, bindingAsk, verify, resolveEntry, admitNavigation, navigationDiagnostics,
  navigationReplay, sampleExtraction, sessionIdleMs = 300000, fixtureRegistry = () => undefined, approvalTtlMs, proposalHoldMs, proposalLimit,
  allowPosting, hosted = false }) {
  const engine = createEngine({ pool, cache: store.cache, recipes: store.recipes, ask, resolveEntry });
  const extractPage = createExtractor(store, ask);
  const checks = verificationQueue(store, verify);
  const approval = approvals({ store, engine, fixtureRegistry, allowPosting, writeImage, ttl: approvalTtlMs, holdMs: proposalHoldMs, limit: proposalLimit });
  const sessions = new Map();
  const closingSessions = new Set();
  const replayDirectory = join(directory, 'programs');

  async function open(url, kind, request, adapter = 'playwright', fixture, page, posting, postingFiles) {
    if (!(hosted ? ['playwright', 'hosted'] : ['playwright', 'extension']).includes(adapter)) {
      throw badRequest(hosted ? 'Set adapter to hosted.' : 'Set adapter to playwright or extension.');
    }
    const { host, url: normalized } = describeUrl(url);
    const id = randomUUID();
    const startedAt = new Date().toISOString();
    const start = clock();
    let started;
    const browserAdapter = page?.interactive && adapter === 'playwright' && !hosted ? 'interactive' : adapter;
    const session = await engine.open(normalized, { request, runId: id, adapter: browserAdapter, fixture, posting, postingFiles, admitEntry: page?.admitEntry,
      readAttachedFile: name => readApprovedFile(directory, name),
      admitDocument: (page || posting) && adapter === 'playwright' && !hosted && admitNavigation ? url => {
        if (!posting && !readUrl(url, undefined, { allowShoppingPage: browserAdapter === 'interactive' })) {
          throw badRequest('Provide a permitted read-only page URL.');
        }
        return admitNavigation(url);
      } : undefined,
      onAcquire: () => {
      started = traces.append({ create: { id, host, kind, startedAt, url: normalized } });
      started.catch(() => {});
    } });
    const run = { id, host, session, start, started, adapter: hosted ? 'hosted' : adapter, sequence: 0, steps: [], failedImages: [],
      pending: Promise.resolve(), recipes: new Set() };
    try {
      const { view } = await engine.view(session, { refreshPage: false, page });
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
  async function writeImage(id, sequence, capture) {
    const written = capture.value ? await measured(async () => {
      const path = `screenshots/${id}/${sequence}.jpg`;
      await mkdir(join(directory, 'screenshots', id), { recursive: true, mode: 0o700 });
      await writeFile(join(directory, path + '.tmp'), capture.value, { mode: 0o600 });
      await rename(join(directory, path + '.tmp'), join(directory, path));
      return { path, url: screenshotUrl(id, sequence), timing: capture.timing };
    }) : {};
    return { screenshot: written.value, screenshotError: capture.error ?? written.error };
  }

  async function attachImage(id, sequence, capture) {
    await traces.append({ image: { id, sequence, ...await writeImage(id, sequence, capture) } });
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
      trace: { navigation: run.session.navigation, gate: run.session.gate, ...trace, timings,
        browserProfile: run.session.target.profile },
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
      return await persist(safety, audit.timing, captures.at(-1)?.[1]);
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

  async function fixtureRun(fixture, data, request, adapter, kind, goal, schema) {
    const releaseSlot = approval.reserve();
    let run;
    try {
      ({ run } = await open(fixture.url, kind, request, adapter, fixture));
    } catch (error) {
      releaseSlot();
      throw error;
    }
    const { session } = run;
    const terminal = { proof: [], needs: [], path: [] };
    let retained = false;
    let discard;
    async function fillStage(current, stage) {
      const filled = await engine.fill(current, data, { model: stage === 1 ? bindingAsk ?? ask : ask, onStep: entry => step(run, entry) });
      terminal.proof.push(...filled.proof.filter(row => row.asked !== undefined || row.required).map(row => ({ ...row, step: stage })));
      terminal.needs.push(...filled.needDetails.filter(need => need.required).map(need => need.question));
      terminal.path.push({ op: 'fill', step: stage, proof: filled.proof });
      terminal.error ??= filled.error ?? filled.gate ?? undefined;
      return filled;
    }
    try {
      await fillStage(session, 1);
      const complete = () => !terminal.error && !terminal.needs.length &&
        terminal.proof.every(row => row.asked === undefined || row.match);
      const action = op => session.target.fixtureAction({ op, url: fixture.url, endpoint: fixture.endpoint });
      if (complete()) {
        const before = await engine.audit(session);
        const advance = before.verified && await action('continue');
        const after = await engine.audit(session);
        const guardClicks = after.frames.reduce((sum, frame) => sum + (frame.continuations ?? 0), 0) -
          before.frames.reduce((sum, frame) => sum + (frame.continuations ?? 0), 0);
        const networkAttempts = after.requests.length - before.requests.length;
        const blockedFormSubmits = after.blockedFormSubmits - before.blockedFormSubmits;
        const verified = advance?.advanced && after.verified && guardClicks === 1 && !networkAttempts && !blockedFormSubmits;
        const continuation = { op: 'continue', id: 'fixture-next', verified: Boolean(verified),
          proof: { guardClicks, networkAttempts, blockedFormSubmits, changed: Boolean(advance?.advanced) } };
        await step(run, { phase: 'continue', actions: [continuation] });
        terminal.path.push(continuation);
        if (verified) {
          const next = await engine.prepare(session.entry, session.target, run.id, session.navigation);
          await fillStage(next, 2);
          const control = finalControl(next.controls);
          if (control) {
            terminal.stop = { url: fixture.url, step: 2, label: control.label, verified: true };
            if (schema) {
              const compiled = compilePage(next.observed, fixture.url);
              terminal.result = await extractPage({ compiled, observed: next.observed, controls: next.controls }, schema);
              if (!terminal.result.valid) terminal.error ??= 'The extracted values do not satisfy the schema';
            }
          }
        } else terminal.error = 'The fixture continuation was refused';
      }
      let proposal;
      let expected;
      let browserClock;
      let capture;
      if (terminal.stop && complete()) {
        expected = await action('propose');
        browserClock = { local: performance.now(), remote: expected?.time };
        const rows = new Map(terminal.proof.filter(row => row.match).map(row => [row.key, row]));
        const requested = Object.entries(data).filter(([, value]) => value != null);
        const fieldsMatch = expected?.fields && hash(expected.fields.map(([name]) => name)) === hash(fixture.keys) &&
          expected.fields.every(([name, tag, type, value, disabled]) => !disabled &&
            ['input', 'textarea'].includes(tag) && !['password', 'file', 'hidden', 'radio', 'checkbox'].includes(type) &&
            (rows.has(name) ? value === String(rows.get(name).onPage) : !value));
        const ready = expected?.control?.role === 'button' && expected.control.label === fixture.label &&
          terminal.stop.label === fixture.label && expected.standard && expected.endpoint === fixture.endpoint &&
          Number.isFinite(browserClock.remote) && expected.method === 'post' && expected.url === fixture.url && fieldsMatch && requested.every(([key]) => rows.has(key));
        if (ready) {
          await step(run, { phase: 'stop', actions: [] });
          capture = await measured(() => engine.capture(session, { fullPage: true }));
          if (capture.value) proposal = commitProposal(run.id, expected, terminal.proof, run.sequence);
        }
      }
      const persist = async (safety, audit) => {
        const status = terminal.error || !safety.verified ? 'error' : terminal.needs.length ? 'needs' : proposal ? 'passed' : 'partial';
        const response = { ...terminal, runId: run.id, status, url: fixture.url, goal, proposal, safety };
        const timings = await save(run, status, { ...response, timings: { audit } }, terminal.error ?
          { runId: run.id, reason: terminal.error } : null);
        return { ...response, timings };
      };
      if (!proposal) return await finish(run, persist);
      const audit = await measured(() => engine.audit(session));
      if (!audit.value?.verified || audit.value.approvedClicks || audit.value.approvedSubmits) {
        proposal = undefined;
        return await finish(run, persist);
      }
      const image = await writeImage(run.id, run.sequence, capture);
      if (!image.screenshot) {
        proposal = undefined;
        return await finish(run, persist);
      }
      Object.assign(run.steps.at(-1)[2], image);
      discard = approval.hold(proposal, session, browserClock, releaseSlot);
      const result = await persist(audit.value, audit.timing);
      queueImages(run, run.failedImages.splice(0));
      retained = true;
      return result;
    } finally {
      if (!retained) {
        if (discard) await discard();
        else await engine.close(session).finally(releaseSlot);
      }
    }
  }

  async function postingAccess(url, adapter) {
    try {
      const posting = await allowPosting?.(url);
      return posting && adapter && adapter !== 'playwright' ? { refusal: commitIssue('commit_adapter_unsupported') } : { posting };
    } catch (error) {
      return { refusal: { code: error.code, message: error.message } };
    }
  }

  async function preparePosting(run, posting, data, staged, terminal) {
    const { session } = run;
    const control = finalControl(session.controls);
    const rows = terminal.proof.filter(row => row.asked !== undefined || row.required);
    if (terminal.error || terminal.gate || terminal.needs.length || !rows.length || rows.some(row => !row.match) ||
        Object.entries(data).some(([key, value]) => value != null && !rows.some(row => row.key === key))) {
      return { refusal: commitIssue('commit_proof_incomplete') };
    }
    if (!control) return { refusal: commitIssue('commit_form_unsupported') };
    const expected = await session.target.proposePosting(control.node).catch(() => undefined);
    const browserClock = { local: performance.now(), remote: expected?.time };
    if (expected?.error) return { refusal: commitIssue(expected.error) };
    if (!expected || expected.url !== posting.url || !Number.isFinite(browserClock.remote)) {
      return { refusal: commitIssue('commit_form_unsupported') };
    }
    if (!postingEndpoint(posting, expected.endpoint)) return { refusal: commitIssue('commit_endpoint_not_allowlisted') };
    // Each selected file must match a proved upload and the bytes copied for this run.
    const files = expected.fields.filter(field => field[2] === 'file').flatMap(field => field[3])
      .map(([name, size]) => JSON.stringify([name, size])).sort();
    const provedFiles = rows.filter(row => row.kind === 'file upload')
      .map(row => JSON.stringify([row.asked, row.file?.expected?.size])).sort();
    const digestsMatch = expected.files.length === files.length && expected.files.every(file => {
      const stagedFile = staged?.uploads.get(file.name);
      return stagedFile?.size === file.size && stagedFile?.sha256 === file.sha256;
    });
    if (hash(files) !== hash(provedFiles) || !digestsMatch || files.length && expected.enctype !== 'multipart/form-data') {
      return { refusal: commitIssue('commit_proof_incomplete') };
    }
    await step(run, { phase: 'stop', actions: [] });
    const capture = await measured(() => engine.capture(session, { fullPage: true }));
    const audit = await measured(() => engine.audit(session));
    const safety = audit.value;
    if (!capture.value || !safety?.verified || safety.approvedClicks || safety.approvedSubmits) {
      return { refusal: commitIssue('commit_blocked') };
    }
    const image = await writeImage(run.id, run.sequence, capture);
    if (!image.screenshot) return { refusal: commitIssue('commit_blocked') };
    Object.assign(run.steps.at(-1)[2], image);
    const proposal = { ...commitProposal(run.id, expected, rows, run.sequence), mode: 'dry' };
    Object.assign(proposal.document, { enctype: expected.enctype, native: expected.native });
    return { proposal, browserClock, safety, auditTiming: audit.timing };
  }

  async function postingRun(posting, data, request, kind, goal) {
    const releaseSlot = approval.reserve();
    let run, discard, retained, staged;
    try {
      staged = await stagePostingFiles(directory, data);
      ({ run } = await open(posting.url, kind, request, 'playwright', undefined, undefined, posting, staged?.uploads));
      const { session } = run;
      if (staged) {
        const release = session.release;
        session.release = () => release().finally(staged.close);
      }
      const target = session.target;
      let terminal = { proof: [], needs: [], needDetails: [], timings: {} };
      let checked;
      if (!target.postingChallenge) checked = { refusal: commitIssue('commit_adapter_unsupported') };
      else if (await target.postingChallenge().catch(() => false)) checked = { refusal: commitIssue('captcha_interactive') };
      else if (session.entry.html || session.error || session.gate) checked = { refusal: commitIssue('commit_form_unsupported') };
      else {
        terminal = await engine.fill(session, data, { model: bindingAsk ?? ask, onStep: entry => step(run, entry) });
        checked = await preparePosting(run, posting, data, staged, terminal);
      }
      const { refusal, proposal, safety, auditTiming, browserClock } = checked;
      const persist = async (safety, audit) => {
        const status = proposal ? 'passed' : refusal?.code === 'captcha_interactive' ? 'finish_manually' :
          !safety?.verified ? 'error' : terminal.needs.length ? 'needs' : 'partial';
        const response = { runId: run.id, url: posting.url, goal, status, proof: terminal.proof, needs: terminal.needs,
          needDetails: terminal.needDetails, safety, proposal, proposalRefusal: refusal, modelCalls: terminal.rounds?.filter(round => round.model).length ?? 0,
          path: kind === 'do' ? [] : undefined, stop: proposal && { url: posting.url, step: 1, label: proposal.control.label, verified: true } };
        const timings = await save(run, status, { ...response, timings: { ...terminal.timings, audit } },
          refusal ? { runId: run.id, reason: refusal.message, code: refusal.code } : null);
        return { ...response, timings };
      };
      if (!proposal) return await finish(run, persist);
      discard = approval.hold(proposal, session, browserClock, releaseSlot, true);
      const response = await persist(safety, auditTiming);
      queueImages(run, run.failedImages.splice(0));
      retained = true;
      return response;
    } finally {
      if (!retained) {
        if (discard) await discard();
        else if (run) await engine.close(run.session).finally(releaseSlot);
        else { await staged?.close(); releaseSlot(); }
      }
    }
  }

  return {
    async approve(id) {
      await traces.flush();
      return approval.approve(id);
    },
    async rejectProposal(id) {
      await traces.flush();
      await approval.reject(id);
    },
    commit: approval.commit,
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
        const location = session.target.browser?.url() ?? session.navigation?.url ?? session.entry.url;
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
        await target.startNavigation({ resolve: resolveEntry, admit: admitNavigation, allowShoppingPage: true });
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
        const result = error || gate ? { url: location, gate, error, errorCode: load.errorCode,
          valid: false, data: null, proof: [], modelCalls: 0 } :
          await extractPage({ ...compiled.value, controls: infer(compiled.value.observed, new Map()) }, plan);
        const response = { ...result, safety, timings: { ...result.timings, load: load.timing, compile: compiled?.timing, total: timer() } };
        return record(response, site, compiled?.value?.compiled.view);
      } finally { await lease.release(); }
    },
    async discoverTaskBoard(url, request, task) {
      const lease = await pool.acquire({ ...request, url }, 'navigation', { signal: task.signal });
      const { target } = lease;
      let result;
      let failure;
      try {
        await target.startNavigation(task);
        result = await discoverBoard({ target, url, store, signal: task.signal });
      } catch (error) { failure = error; }
      finally { await lease.release(); }
      const safety = await target.navigationAudit();
      if (!safety.verified || failure) return { error: failure?.message ?? 'Browser safety could not be verified', errorCode: failure?.code, safety };
      return { ...result, safety };
    },
    async perform({ url, goal, data = {}, stopAt, schema, adapter, labels, required }, request, task) {
      if (stopAt !== 'submit') throw badRequest('Set stopAt to "submit".');
      validateData(data, 'dry', true);
      const site = describeUrl(url);
      const plan = navigationGoal(goal, data);
      const extraction = performSchema(schema, plan, goal);
      const fixture = !task && fixtureRegistry()?.page(site.url);
      if (fixture && !plan.refused && fillsGoal(plan, goal)) {
        validateData(data, 'dry');
        return fixtureRun(fixture, data, request, adapter, 'do', goal, extraction);
      }
      const permit = !task && !plan.refused && !extraction && fillsGoal(plan, goal) ? await postingAccess(site.url, adapter) : {};
      if (permit.posting) return postingRun(permit.posting, data, request, 'do', goal);
      validateData(data, 'dry');
      if (adapter !== undefined && adapter !== 'playwright' && !(hosted && adapter === 'hosted')) {
        throw badRequest('The do adapter requires a registered approval fixture.');
      }
      const id = task?.runId ?? randomUUID();
      const startedAt = new Date().toISOString();
      const lease = await pool.acquire({ ...request, url: site.url }, 'do', { signal: task?.signal });
      try {
        store.create({ id, host: site.host, kind: 'do', startedAt, url: site.url });
        await lease.target.startNavigation(task ?? { resolve: resolveEntry, admit: admitNavigation, allowShoppingPage: Boolean(labels) });
        const { response, steps, edges, terminal, plans } = await perform({ id, target: lease.target, engine, site, goal, plan, data,
          schema: extraction, extractPage, store, ask: task ? task.ask : ask, bindingAsk: task ? task.ask : bindingAsk ?? ask,
          diagnostics: navigationDiagnostics, replay: navigationReplay?.(), task, labels, required });
        let capture = response.stop && await measured(() => lease.target.screenshot(task ? { fullPage: true, timeout: 5000 } : undefined));
        if (task && capture?.error) capture = await measured(() => lease.target.screenshot({ timeout: 4000 }));
        await lease.release();
        response.safety = await lease.target.navigationAudit();
        if (!response.safety.verified) {
          response.status = 'error';
          response.error ??= 'Browser safety could not be verified';
        }
        const reason = response.error ?? response.gate ?? response.needs[0]?.field ??
          response.proof.find(field => field.asked !== undefined && !field.match)?.reason;
        const failure = reason ? { runId: id, reason, kind: null } : null;
        const provedPlans = !task && response.status === 'passed' ? plans : [];
        if (response.stop) response.proposalRefusal = permit.refusal ?? proposalRefusal;
        if (task) response.taskId = task.id;
        if (task && capture) {
          const image = await writeImage(id, steps.length, capture);
          response.screenshot = image.screenshot;
          Object.assign(steps.at(-1), image);
        }
        store.save(id, { host: site.host, status: response.status, totalMs: response.timings.total.ms,
          metadata: { url: site.url, goal, modelCalls: response.modelCalls, failure }, trace: response, steps,
          edges: response.safety.verified ? edges : [], navigationGoal: plan.key, terminal: response.safety.verified ? terminal : null,
          plans: provedPlans });
        if (!task && capture) queueImages({ id }, [[steps.length, capture]]);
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
      const { edges, terminal, visits, ...navigation } = result;
      const trace = { ...navigation, visited: visits.map(({ url, title }) => ({ url, title })) };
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
      validateData(data, mode, true);
      const site = describeUrl(url);
      const fixture = fixtureRegistry()?.page(site.url);
      if (fixture) {
        validateData(data, mode);
        return fixtureRun(fixture, data, request, adapter, 'fill');
      }
      const permit = await postingAccess(site.url, adapter);
      if (permit.posting) return postingRun(permit.posting, data, request, 'fill');
      validateData(data, mode);
      const { run } = await open(url, 'fill', request, adapter);
      const scope = planScope(url, data);
      const previous = store.latestPlan(scope);
      let result;
      try {
        result = await engine.fill(run.session, data, { mode, model: bindingAsk ?? ask, managed: true, previous, onStep: entry => step(run, entry) });
      } catch (error) {
        result = { proof: [], needs: [], timings: {}, error: String(error) };
      }
      const { proof, needs, needDetails, error, sections, rounds, cache, managed } = result;
      const repairs = managed?.repairs ?? [];
      const boundary = !error && !result.gate && finalControl(run.session.controls);
      const refusal = boundary ? permit.refusal ?? proposalRefusal : undefined;
      const timings = await finish(run, (safety, audit) => {
        const { status, failure } = disposition(result, safety, run.id);
        if (safety.verified && !error && run.fingerprint && managed) {
          store.commitPlan({ ...managed, scope, previous, host: run.host, fingerprint: run.fingerprint,
            runId: run.id, job: verify ? managed.job : undefined });
        }
        return save(run, status, { proof, needs, needDetails, error, sections, rounds, cache, repairs, safety, proposalRefusal: refusal,
          timings: { ...result.timings, audit } }, failure, result);
      });
      return { runId: run.id, proof, needs, needDetails, timings, cache, repairs, proposalRefusal: refusal };
    },
    async session(url, request, adapter, page) {
      const { run, view } = await open(url, 'session', request, adapter, undefined, page);
      if (run.session.error) {
        const failure = { runId: run.id, reason: run.session.error, kind: null };
        await finish(run, (safety, audit) => save(run, 'error', { safety, error: run.session.error, timings: { audit } }, failure));
        return { sessionId: run.id, view, ...(page && { error: run.session.error }) };
      }
      let safety;
      try {
        safety = await engine.audit(run.session);
        await save(run, 'open', { safety }, null);
      } catch (error) {
        await engine.close(run.session);
        throw error;
      }
      sessions.set(run.id, run);
      touch(run);
      return { sessionId: run.id, view, ...(page && { safety, visits: run.session.target.browser?.visits() }) };
    },
    view: (id, page) => withSession(id, async run => {
      const response = await engine.view(run.session, { page });
      await step(run, { phase: 'view', ...response, actions: [], timing: response.view.timings.view });
      await traces.append({ steps: run.steps });
      run.steps = [];
      return page ? { ...response, safety: await engine.audit(run.session), visits: run.session.target.browser?.visits() } : response;
    }),
    act: (id, intents, details) => withSession(id, async run => {
      const { diff, receipts, view } = await engine.act(run.session, intents, entry => step(run, entry), { changedView: details });
      const safety = await engine.audit(run.session);
      const timings = await save(run, 'open', { safety }, null);
      if (run.failedImages.length) queueImages(run, run.failedImages.splice(0));
      return { diff, receipts, ...(details && { safety, timings, view,
        url: run.session.target.browser?.url() ?? run.session.navigation?.url ?? run.session.entry.url }) };
    }),
    interact: (id, verb, input) => withSession(id, async run => {
      let plan;
      let codeWithPageInputs;
      if (verb === 'execute' && input.planId) {
        const path = join(replayDirectory, input.planId + '.json');
        plan = await readFile(path, 'utf8').then(JSON.parse, error => {
          if (error.code === 'ENOENT') throw notFound('Replay plan');
          throw error;
        });
        if (input.repair === true && !ask) throw badRequest('Configure a repair model or supply a single target patch.');
        input = { ...input, code: plan.code, replayUrl: plan.url, savedTargets: plan.targets,
          inputs: { ...plan.inputs, ...input.inputs }, literalInputs: undefined, savedPageInputs: plan.pageInputs,
          repairAsk: input.repair === true ? failure => requestTargetRepair(ask, failure) : undefined };
      } else if (verb === 'execute') {
        const { bindLiteralInputs } = await import('./mcp-program.mjs');
        const bound = bindLiteralInputs(input.code, input.inputs);
        const { code, inputs, literalInputs } = bound;
        codeWithPageInputs = bound.codeWithPageInputs;
        input = { ...input, code, inputs, literalInputs, savedPageInputs: undefined };
      }
      const { safety, ...result } = await interact(run.session, engine, verb, input, entry => step(run, entry));
      if (verb === 'execute' && !result.failed && result.assertions > 0) {
        const repair = result.repair;
        const pageInputs = plan?.pageInputs ?? result.pageInputs;
        const defaults = plan?.inputs ?? Object.fromEntries(Object.entries(input.inputs ?? {})
          .filter(([name]) => !Object.hasOwn(pageInputs, name)));
        result.planId = input.planId && !repair ? input.planId : randomUUID();
        result.planVersion = (plan?.version ?? 1) + Number(Boolean(repair));
        result.inputNames = [...Object.keys(defaults), ...Object.keys(pageInputs)];
        if (!plan || repair) {
          await mkdir(replayDirectory, { recursive: true, mode: 0o700 });
          const saved = repair ? { ...plan, version: result.planVersion, previousPlanId: input.planId, repair,
            targets: { ...plan.targets, [repair.step]: result.targets[repair.step] } } :
            { version: 1, url: result.startUrl, code: codeWithPageInputs?.(pageInputs) ?? input.code, inputs: defaults, targets: result.targets,
              ...(Object.keys(pageInputs).length && { pageInputs }) };
          await writeFile(join(replayDirectory, result.planId + '.json'), JSON.stringify(saved), { mode: 0o600, flag: 'wx' });
        }
      }
      if (verb === 'act' || verb === 'code' || verb === 'execute' || verb === 'finish') {
        await save(run, 'open', { safety }, null);
        if (run.failedImages.length) queueImages(run, run.failedImages.splice(0));
      }
      return result;
    }),
    async closeSession(id) {
      const run = sessions.get(id);
      if (!run) throw notFound('Session');
      await remove(run);
    },
    afterFillResponse: checks.schedule,
    waitForVerification: checks.idle,
    waitForImages: id => images.get(id)?.catch(() => {}),
    async close() {
      for (const run of sessions.values()) remove(run);
      await Promise.allSettled([...closingSessions, approval.close()]);
    },
    flushImages: () => Promise.allSettled(images.values()),
  };
}
