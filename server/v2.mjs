import { performance } from 'node:perf_hooks';
import { badRequest, HttpError, issue } from './errors.mjs';

const verbs = new Set(['see', 'act', 'run', 'extract', 'screenshot', 'point', 'code']);
export const isV2 = path => path === '/v2' || path?.startsWith('/v2/');
export const isVerb = path => verbs.has(path.slice(4));

export function envelope({ data = null, proof = [], needs = [], id, task, timings = {}, error = null } = {}, base, start) {
  return { ok: !error, data, proof, needs, run: id ? { id, url: base + (task ? '/#tasks/' : '/#runs/') + encodeURIComponent(id) } : null,
    timings: { ...timings, requestMs: +(performance.now() - start).toFixed(2) }, error };
}

function pageError(result, fallback, message) {
  if (result.safety?.verified === false) return issue('browser_unverified', 'Hopper could not verify browser safety.');
  if (result.gate) return issue('page_gated', 'Hopper stopped at ' + result.gate + '.');
  return issue(result.errorCode ?? fallback, message);
}

export async function callVerb(verb, input, { service, tasks, source, admit }) {
  if (verb === 'see') {
    const { url, sessionId, adapter, keepOpen = true, detail, focus, interactive = false } = input;
    if ((url === undefined) === (sessionId === undefined) || typeof keepOpen !== 'boolean' ||
        sessionId !== undefined && (typeof sessionId !== 'string' || !sessionId || !keepOpen || adapter !== undefined)) {
      throw badRequest('Provide one URL or sessionId. Use adapter and keepOpen only with a URL.');
    }
    if (typeof interactive !== 'boolean' || detail !== undefined && !['brief', 'normal', 'full'].includes(detail) ||
        focus !== undefined && (typeof focus !== 'string' || !/^n\d+$/.test(focus))) throw badRequest('Invalid view options.');
    if (url !== undefined) await admit(url);
    const page = interactive ? { interactive, detail, focus } : true;
    const result = url === undefined ? await service.view(sessionId, page) : await service.session(url, source, adapter, page);
    const { view, safety, error, diff, sessionId: id = sessionId } = result;
    const gate = view.gate !== 'form unavailable' && view.gate;
    const failed = error || gate || !safety?.verified;
    const open = !failed && keepOpen;
    if (url !== undefined && !open && !error) await service.closeSession(id);
    return { id, data: { ...view, sessionId: open ? id : null, diff: diff ?? '' }, timings: view.timings,
      proof: [{ safetyVerified: safety?.verified ?? false }],
      error: failed ? pageError({ safety, gate }, 'page_read_failed', 'Hopper could not read the page.') : null };
  }
  if (['screenshot', 'point', 'code'].includes(verb) || verb === 'act' && (input.actions !== undefined || input.op !== undefined)) {
    const { sessionId, url } = input;
    if (verb === 'code' && sessionId !== undefined && url !== undefined) throw badRequest('Provide one URL or sessionId.');
    if (verb === 'code' && url !== undefined && sessionId === undefined) {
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
    const result = await service.interact(sessionId, verb, { ...input, actions });
    return { id: sessionId, data: { sessionId, url: result.url, diff: result.diff, view: result.view, result: result.result, guard: result.guard },
      needs: result.needs,
      proof: result.receipts, timings: { action: result.timing },
      error: result.failed ? issue('browser_action_failed', result.needs[0]?.question ??
        result.receipts.find(r => r.error)?.error ?? 'Hopper could not verify the action.') : null };
  }
  if (verb === 'act') {
    const { sessionId, intents } = input;
    if (typeof sessionId !== 'string' || !sessionId) throw badRequest('Provide the sessionId returned by see.');
    const { diff, receipts, safety, timings, url, view } = await service.act(sessionId, intents, true);
    const failed = receipts.some(action => action.verified !== true || action.error);
    return { id: sessionId, data: { diff, url, view }, proof: receipts.map(({ diff, timing, ...receipt }) => receipt), timings,
      error: failed || !safety.verified ? pageError({ safety }, 'intent_failed', 'Hopper could not prove every action.') : null };
  }
  if (verb === 'extract') {
    const result = await service.extract(input, source);
    return { id: result.runId, data: result.data, proof: result.proof, needs: result.missing ?? [], timings: result.timings,
      error: result.valid ? null : pageError(result, result.error ? 'page_read_failed' : 'extraction_incomplete',
        result.error ? 'Hopper could not read the page.' : 'The proved values do not satisfy the schema.') };
  }
  if (input.steps !== undefined) {
    const { url, goal, steps, schema } = input;
    if (typeof goal !== 'string' || !goal.trim() || input.sources !== undefined || input.data !== undefined ||
        !Array.isArray(steps) || !steps.length || steps.length > 24 || steps.some(step => !step || typeof step.label !== 'string')) {
      throw badRequest('Provide a URL, a goal and 1 to 24 labeled steps. Use data alone for automatic form filling.');
    }
    const options = { service, tasks, source, admit };
    const opened = await callVerb('see', { url, interactive: true }, options);
    if (opened.error) return opened;
    const acted = await callVerb('act', { sessionId: opened.id, actions: steps }, options);
    if (acted.error || !schema) return acted;
    const extracted = await callVerb('extract', { sessionId: opened.id, schema }, options);
    return { ...extracted, data: { ...acted.data, values: extracted.data }, proof: [...acted.proof, ...extracted.proof] };
  }
  const { url, goal, data, stopAt = 'submit', sources, limit, schema, adapter, criteria, perCompanyCap, profileId, answerBank } = input;
  if (stopAt !== 'submit') throw badRequest('Set stopAt to "submit".');
  if (sources !== undefined || limit !== undefined) {
    if (url !== undefined || schema !== undefined || adapter !== undefined) throw badRequest('Use sources and limit for a background run.');
    if (!tasks) throw new HttpError(400, 'tasks_unavailable', 'Background runs are unavailable in hosted mode.');
    const task = tasks.create({ goal, profile: data ?? {}, sources, limit, criteria, perCompanyCap, profileId, answerBank });
    return { id: task.id, task: true, data: { status: task.status, progress: task.progress }, accepted: true };
  }
  const result = await service.perform({ url, goal, data, stopAt, schema, adapter, labels: true }, source);
  const lastUrl = result.path?.filter(step => step.op === 'navigate' || step.op === 'continue' && step.url).at(-1);
  return { id: result.runId, data: { status: result.status, url: lastUrl?.url ?? lastUrl?.to ?? result.url,
    stop: result.stop, values: result.result?.data, proposal: result.proposal, proposalRefusal: result.proposalRefusal,
    cache: { plan: [result.cache].flat().filter(Boolean).some(hit => hit.whole),
      sections: [result.cache].flat().filter(Boolean).reduce((total, hit) => total + (hit.sections?.length ?? 0), 0),
      navigation: result.navigationCache ?? 0, extraction: Boolean(result.extractionCache) } },
    proof: [...result.proof, ...(result.result?.proof ?? []),
      ...result.path.filter(step => step.op === 'navigate' || step.op === 'continue').map(({ op, from, to, proof, verified }) =>
        ({ op, from, to, proof, verified })), { safetyVerified: result.safety?.verified ?? false }],
    needs: result.needDetails?.length ? result.needDetails : result.needs, timings: result.timings,
    error: ['error', 'gated'].includes(result.status) ? pageError(result, 'goal_incomplete', 'Hopper could not complete the goal.') : null };
}
