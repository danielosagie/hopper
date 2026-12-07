import { performance } from 'node:perf_hooks';
import { badRequest, HttpError, issue, protectedDestination, publicError } from './errors.mjs';
import { checkVisits, requiredVisits } from './required-visits.mjs';
import { compactTimings } from '../src/timing.mjs';
import { snapshotCall } from '../src/mcp-targets.mjs';

const verbs = new Set(['snapshot', 'execute', 'done', 'see', 'act', 'run', 'extract', 'screenshot', 'point', 'code', 'finish']);
export const isV2 = path => path === '/v2' || path?.startsWith('/v2/');
export const isVerb = path => verbs.has(path.slice(4));

export function envelope({ data = null, proof = [], needs = [], id, task, timings = {}, error = null, answer, visits } = {}, base, start) {
  return compactTimings({ ok: !error, data, ...(answer !== undefined && !error && { answer }),
    ...(visits && { visited: visits.map(({ url, title }) => ({ url, title })) }),
    proof, needs, run: id ? { id, url: base + (task ? '/#tasks/' : '/#runs/') + encodeURIComponent(id) } : null,
    timings: { ...timings, requestMs: +(performance.now() - start).toFixed(2) }, error });
}

function pageError(result, fallback, message) {
  if (result.safety?.verified === false) return issue('browser_unverified', 'Hopper could not verify browser safety.');
  if (result.gate) return issue('page_gated', 'Hopper stopped at ' + result.gate + '.');
  if (result.errorCode === 'protected_destination') return publicError(protectedDestination());
  return issue(result.errorCode ?? fallback, message);
}

const isTargetIntentError = message => /^(?:Error:\s*)?(?:Intent does not match an available field|form unavailable)/i.test(message ?? '');

async function intentError(service, sessionId, message) {
  const snapshot = await service.view(sessionId, { interactive: true, detail: 'full' }).catch(() => undefined);
  const fixes = { text: 'fill', textarea: 'fill', dropdown: 'choose', choice: 'choose', toggle: 'check', file: 'upload' };
  const fields = (snapshot?.view?.json ?? []).filter(field => field.visible && !field.commit && fixes[field.kind]);
  const candidates = fields.slice(0, 6).map(field => ({ id: field.id, op: fixes[field.kind], hint: field.label }));
  return issue('intent_failed', message, snapshotCall(false, sessionId), candidates);
}

function validProgramRepair(repair) {
  return repair && typeof repair === 'object' && Object.keys(repair).length === 2 &&
    typeof repair.step === 'string' && /^\d+\.\d+\.\d+(?:\.to)?$/.test(repair.step) &&
    repair.target && typeof repair.target === 'object' && Object.keys(repair.target).length === 2 &&
    typeof repair.target.name === 'string' && repair.target.name.length <= 180 &&
    typeof repair.target.path === 'string' && repair.target.path.length > 0 && repair.target.path.length <= 1000;
}

export async function callVerb(verb, input, { service, tasks, source, admit }) {
  if (verb === 'snapshot' || verb === 'see') {
    const snapshot = verb === 'snapshot';
    const { url, sessionId, adapter, keepOpen = true, detail = 'normal', focus, interactive = snapshot, deep = false, reset = false } = input;
    if ((url === undefined) === (sessionId === undefined) || typeof keepOpen !== 'boolean' ||
        sessionId !== undefined && (typeof sessionId !== 'string' || !sessionId || !keepOpen || adapter !== undefined)) {
      throw badRequest('Provide one URL or sessionId. Use adapter and keepOpen only with a URL.');
    }
    if (typeof interactive !== 'boolean' || typeof deep !== 'boolean' || typeof reset !== 'boolean' ||
        !['brief', 'normal', 'full'].includes(detail) ||
        focus !== undefined && (typeof focus !== 'string' || !focus.trim() || focus.length > 200)) throw badRequest('Invalid view options.');
    const admitEntry = destination => admit(destination, { allowShoppingPage: interactive });
    // The extension verifies the exact URL of the already fenced tab before issuing its lease.
    if (url !== undefined && adapter !== 'extension') await admitEntry(url);
    const page = snapshot || interactive || adapter === 'extension' ?
      { interactive: snapshot || interactive, detail, focus, deep, snapshot, reset,
        ...(adapter === 'extension' && { admitEntry }) } : true;
    const result = url === undefined ? await service.view(sessionId, page) : await service.session(url, source, adapter, page);
    const { view, safety, error, diff, snapshotDiff, sessionId: id = sessionId } = result;
    const gate = view.gate !== 'form unavailable' && view.gate;
    const failed = error || gate || !safety?.verified;
    const open = !failed && keepOpen;
    if (url !== undefined && !open && !error) await service.closeSession(id);
    const data = snapshot && snapshotDiff !== undefined && !failed ?
      { url: view.url, title: view.title, diff: snapshotDiff } : { ...view, diff: diff ?? '' };
    return { id, data: { ...data, sessionId: open ? id : null }, timings: view.timings, visits: result.visits,
      proof: [{ safetyVerified: safety?.verified ?? false }],
      error: failed ? pageError({ safety, gate }, 'page_read_failed', 'Hopper could not read the page.') : null };
  }
  if (verb === 'done') verb = 'finish';
  if (['screenshot', 'point', 'code', 'execute', 'finish'].includes(verb) || verb === 'act' && (input.actions !== undefined || input.op !== undefined)) {
    const { sessionId, url } = input;
    if (verb === 'execute' && ((input.code === undefined) === (input.planId === undefined) ||
        input.code !== undefined && (typeof input.code !== 'string' || !input.code.trim() || input.code.length > 12000) ||
        input.planId !== undefined && (typeof input.planId !== 'string' ||
          !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(input.planId)))) {
      throw badRequest('Provide one program body of up to 12000 characters or a replay plan ID.');
    }
    if (verb === 'execute') {
      const { inputs, rebase, repair } = input;
      if (inputs !== undefined && (!inputs || typeof inputs !== 'object' || Array.isArray(inputs) ||
          JSON.stringify(inputs).length > 12000) ||
          rebase !== undefined && (typeof rebase !== 'boolean' || !input.planId) ||
          repair !== undefined && (!input.planId || repair !== true && !validProgramRepair(repair))) {
        throw badRequest('Use a JSON input object and, on replay, rebase or a single target repair.');
      }
    }
    if (sessionId !== undefined && url !== undefined && !(verb === 'act' && input.op === 'goto')) {
      throw badRequest('Provide one starting URL or sessionId.');
    }
    if (url !== undefined && sessionId === undefined && ['act', 'code', 'execute', 'screenshot'].includes(verb)) {
      if (verb === 'act' && input.op === 'goto') throw badRequest('Put goto in actions when opening a starting URL.');
      const opened = await callVerb('see', { url, interactive: true }, { service, tasks, source, admit });
      if (opened.error) return opened;
      return callVerb(verb, { ...input, url: undefined, sessionId: opened.id }, { service, tasks, source, admit });
    }
    if (typeof sessionId !== 'string' || !sessionId) throw badRequest('Provide the sessionId returned by see.');
    const actions = input.actions ?? (input.op !== undefined ? [input] : undefined);
    if (verb === 'act' && (input.intents !== undefined || input.actions !== undefined && input.op !== undefined ||
        !Array.isArray(actions) || !actions.length || actions.length > 24)) {
      throw badRequest('Provide 1 to 24 browser actions.');
    }
    let result;
    try {
      result = await service.interact(sessionId, verb, { ...input, actions });
    } catch (error) {
      if (!/^The page submit guard could not be verified\.?$/.test(error?.message ?? '')) throw error;
      return { id: sessionId, error: issue('browser_unverified', error.message, snapshotCall(false, sessionId)) };
    }
    const failed = result.receipts.find(row => row.error);
    return { id: sessionId, data: { sessionId, url: result.url, diff: result.diff, view: result.view, result: result.result, guard: result.guard,
      ...(verb === 'execute' && { statements: result.statements, failure: result.failure, planId: result.planId, planVersion: result.planVersion, inputNames: result.inputNames,
        rebindings: result.rebindings, repair: result.repair, repairRequested: result.repairRequested, requests: result.requests }) },
      visits: result.visits,
      needs: result.needs,
      proof: result.receipts, timings: { action: result.timing },
      error: result.failed ? issue(result.needs[0]?.kind === 'action_approval' ? 'action_approval' : 'browser_action_failed', result.needs[0]?.question ??
        failed?.error ?? 'Hopper could not verify the action.', failed?.saw?.next,
        failed?.saw?.candidates) : null };
  }
  if (verb === 'act') {
    const { sessionId, intents } = input;
    if (typeof sessionId !== 'string' || !sessionId) throw badRequest('Provide the sessionId returned by see.');
    let acted;
    try {
      acted = await service.act(sessionId, intents, true);
    } catch (error) {
      if (!isTargetIntentError(error?.message)) throw error;
      return { id: sessionId, error: await intentError(service, sessionId, error.message) };
    }
    const { diff, receipts, safety, timings, url, view } = acted;
    const failed = receipts.find(action => action.verified !== true || action.error);
    const error = safety.verified && isTargetIntentError(failed?.error) ? await intentError(service, sessionId, failed.error) :
      failed || !safety.verified ? pageError({ safety }, 'intent_failed', failed?.error ?? 'Hopper could not prove every action.') : null;
    return { id: sessionId, data: { diff, url, view }, proof: receipts.map(({ diff, timing, ...receipt }) => receipt), timings,
      error };
  }
  if (verb === 'extract') {
    const result = await service.extract(input, source);
    return { id: result.runId, data: result.data, answer: result.valid ? result.data : undefined,
      proof: result.proof, needs: result.missing ?? [], timings: result.timings,
      error: result.valid ? null : pageError(result, result.error ? 'page_read_failed' : 'extraction_incomplete',
        result.error ? 'Hopper could not read the page.' : 'The proved values do not satisfy the schema.') };
  }
  if (input.steps !== undefined || input.code !== undefined) {
    const { url, sessionId, goal, steps, code, schema, stopAt = 'submit' } = input;
    if (typeof goal !== 'string' || !goal.trim() || stopAt !== 'submit' || input.sources !== undefined || input.data !== undefined ||
        (steps === undefined) === (code === undefined) ||
        (steps !== undefined && (!Array.isArray(steps) || !steps.length || steps.length > 24 ||
          steps.some(step => !step || typeof step.op !== 'string'))) ||
        (code !== undefined && (typeof code !== 'string' || !code.trim() || code.length > 6000))) {
      throw badRequest('Provide a goal and either guarded code or 1 to 24 browser steps. Use data alone for automatic form filling.');
    }
    const options = { service, tasks, source, admit };
    const opened = await callVerb('see', { url, sessionId, interactive: true }, options);
    if (opened.error) return opened;
    const required = requiredVisits(goal, input.requiredVisits, opened.visits?.[0]?.url ?? url);
    const acted = await (code === undefined ? callVerb('act', { sessionId: opened.id, actions: steps }, options) :
      callVerb('code', { sessionId: opened.id, code }, options));
    if (acted.error) return acted;
    const missed = checkVisits(required, acted.visits ?? []);
    if (missed) return { ...acted, error: missed };
    if (!schema) return { ...acted, ...(code !== undefined && acted.data.result != null && { answer: acted.data.result }) };
    const extracted = await callVerb('extract', { sessionId: opened.id, schema }, options);
    return { ...extracted, visits: acted.visits, data: { ...acted.data, values: extracted.data },
      proof: [...acted.proof, ...extracted.proof] };
  }
  const { url, goal, data, stopAt = 'submit', sources, limit, schema, adapter, criteria, perCompanyCap, profileId, answerBank } = input;
  if (stopAt !== 'submit') throw badRequest('Set stopAt to "submit".');
  if (sources !== undefined || limit !== undefined) {
    if (url !== undefined || schema !== undefined || adapter !== undefined || input.sessionId !== undefined || input.requiredVisits !== undefined) {
      throw badRequest('Use sources and limit for a background run.');
    }
    if (!tasks) throw new HttpError(400, 'tasks_unavailable', 'Background runs are unavailable in hosted mode.');
    const task = tasks.create({ goal, profile: data ?? {}, sources, limit, criteria, perCompanyCap, profileId, answerBank });
    return { id: task.id, task: true, data: { status: task.status, progress: task.progress }, accepted: true };
  }
  if (input.sessionId !== undefined) throw badRequest('Provide a URL or use steps or code with a sessionId.');
  const required = requiredVisits(goal, input.requiredVisits, url);
  const result = await service.perform({ url, goal, data, stopAt, schema, adapter, labels: true, required }, source);
  const visits = result.visits ?? [];
  const missed = checkVisits(required, visits);
  const lastUrl = result.path?.filter(step => step.op === 'navigate' || step.op === 'continue' && step.url).at(-1);
  return { id: result.runId, visits, answer: result.status === 'passed' && result.result?.valid ? result.result.data : undefined,
    data: { status: missed && result.status === 'passed' ? 'partial' : result.status, url: lastUrl?.url ?? lastUrl?.to ?? result.url,
    stop: result.stop, values: result.result?.data, proposal: result.proposal, proposalRefusal: result.proposalRefusal,
    cache: { plan: [result.cache].flat().filter(Boolean).some(hit => hit.whole),
      sections: [result.cache].flat().filter(Boolean).reduce((total, hit) => total + (hit.sections?.length ?? 0), 0),
      navigation: result.navigationCache ?? 0, extraction: Boolean(result.extractionCache) } },
    proof: [...result.proof, ...(result.result?.proof ?? []),
      ...result.path.filter(step => step.op === 'navigate' || step.op === 'continue').map(({ op, from, to, proof, verified }) =>
        ({ op, from, to, proof, verified })), { safetyVerified: result.safety?.verified ?? false }],
    needs: result.needDetails?.length ? result.needDetails : result.needs, timings: result.timings,
    error: result.errorCode === 'required_page_unvisited' ? missed :
      ['error', 'gated'].includes(result.status) ? pageError(result, 'goal_incomplete', 'Hopper could not complete the goal.') : missed ?? null };
}
