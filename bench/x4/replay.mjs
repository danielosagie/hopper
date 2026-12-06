import { dispatchAnswer, lastObject } from './check.mjs';

function urls(oldUrl, newUrl) {
  return text => typeof text === 'string' ? text.replaceAll(oldUrl, newUrl) : text;
}

export function replayCalls(trace, prior, current) {
  const rebase = urls(prior.url, current.url);
  const saved = new Map((prior.nativePlans ?? []).map(plan => [plan.id, plan]));
  return trace.filter(call => call.name !== 'screenshot').map(({ name, args, text }) => {
    let next = { ...args };
    const definition = current.tools?.find(tool => tool.name === name);
    const plan = name === 'hopper_execute' || name === 'execute'
      ? saved.get(lastObject(text)?.planId ?? next.planId) : undefined;
    if (plan && definition?.inputSchema?.properties?.rebase) {
      next = { planId: plan.id, rebase: true, ...(next.inputs && { inputs: next.inputs }) };
    } else if (plan && next.planId) {
      next.code = plan.code;
      delete next.planId;
    }
    if (next.url) next.url = rebase(next.url);
    if (next.code) next.code = rebase(next.code);
    if (next.sessionId && current.hopperId) delete next.sessionId;
    return { name, args: next };
  });
}

function outputCandidates(text) {
  const object = lastObject(text);
  return [object?.result?.value, object?.result?.result, object?.result, object?.answer, object, text]
    .filter(value => value != null);
}

export function replayAnswer(outputs, fallback, answerShape) {
  if (!answerShape) return fallback;
  for (const output of [...outputs].reverse()) {
    if (output.isError) continue;
    for (const part of output.content ?? []) {
      if (part.type !== 'text') continue;
      for (const candidate of outputCandidates(part.text)) {
        if (typeof candidate === 'object') {
          const keys = Object.keys(candidate).map(key => key.toLowerCase().replace(/[^a-z]/g, ''));
          if (answerShape.receipt && keys.some(key => /receipt/.test(key)) ||
              answerShape.loadId && keys.some(key => /loadid/.test(key))) return candidate;
        } else if (answerShape.loadId) {
          const fields = dispatchAnswer(candidate);
          if (fields) return fields;
        } else if (answerShape.receipt) {
          const receipts = [...new Set(String(candidate).match(/\bPV-[A-Z0-9]+\b/gi) ?? [])];
          if (receipts.length === 1) return { receipt: receipts[0] };
        }
      }
    }
  }
  return fallback;
}
