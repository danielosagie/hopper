import { compilePage } from '../src/page-view.mjs';
import { clean, parents, textOf } from '../src/observe.mjs';
import { clock, measured } from '../src/timing.mjs';
import { describeUrl } from './engine.mjs';
import { extractionSchema } from './extraction.mjs';
import { taskFieldAnswers } from './task-questions.mjs';
import { maxGoalModelCalls, navigate } from './navigation.mjs';
import { continuationLabel } from '../extension/click-policy.js';
import { stepSaveNeed } from '../src/navigation-guard.mjs';
import { infer } from '../src/infer.mjs';
import { checkVisits } from './required-visits.mjs';

const maxFormSteps = 10;
const terminalName = /\b(?:submit|publish|apply|send|finish|done|complete|confirm|post|list\s+(?:this\s+item|it)|place\s+order|pay|delete|remove|discard|withdraw)\b/i;
const readFields = ['title', 'price', 'condition'];
export const fillsGoal = (plan, goal) => plan.key === 'job application' || /\b(?:fill|enter|complete)\b/i.test(goal);

export function declaredStep(compiled) {
  const candidates = compiled.nodes.filter(node => node.tag === 'button' && 'data-fc-continue' in node.attrs);
  if (candidates.length > 1) throw Error('More than one continuation is visible');
  const node = candidates[0];
  if (!node) return;
  const from = [...parents(node.parent)].find(parent => 'data-fc-step' in parent.attrs)?.attrs.id;
  const to = node.attrs['data-fc-continue'];
  if (!from || !to || from === to) throw Error('The continuation must name a different declared step');
  return { from, to, label: clean(textOf(node)), node: { backendNodeId: node.backend, frame: node.frame } };
}

export function plainStep(control) {
  if (!control?.visible || control.kind !== 'button' || control.popup ||
      !continuationLabel.test(control.own || control.label) || 'data-fc-continue' in control.node.attrs) return;
  const { node, label } = control;
  return { plain: true, control: node, label, node: { backendNodeId: node.backend, frame: node.frame } };
}

export function finalControl(controls, nodes = []) {
  const intermediate = /^(?:next|continue|save)\b/i;
  const submit = controls.find(control => control.visible && !control.popup && !intermediate.test(control.label) &&
    (control.node.attrs.type === 'submit' ||
      control.node.tag === 'button' && !control.node.attrs.type && control.form && terminalName.test(control.label)));
  if (submit) return submit;
  const disabledSubmit = nodes.find(node => node.visible && node.attrs.type === 'submit' &&
    ['button', 'input'].includes(node.tag) && ('disabled' in node.attrs || node.attrs['aria-disabled'] === 'true') &&
    !intermediate.test(clean(node.attrs['aria-label'] || node.attrs.value || textOf(node))) &&
    !continuationLabel.test(clean(node.attrs['aria-label'] || node.attrs.value || textOf(node))));
  if (disabledSubmit) return { node: disabledSubmit, label: clean(
    disabledSubmit.attrs['aria-label'] || disabledSubmit.attrs.value || textOf(disabledSubmit)) };
  const buttons = controls.filter(control => control.visible && control.commit && control.kind === 'button' && !control.popup &&
    (terminalName.test(control.label) || terminalName.test(control.own)));
  return buttons.find(control => control.form) ?? buttons[0];
}

export function performSchema(schema, plan, goal) {
  if (schema !== undefined) return extractionSchema(schema);
  const fields = plan.price ? ['title', 'price'] : /\b(?:read|extract|report|return)\b/i.test(goal) ?
    readFields.filter(field => new RegExp('\\b' + field + '\\b', 'i').test(goal)) : [];
  if (fields.length) return extractionSchema({ type: 'object', required: fields, additionalProperties: false,
    properties: Object.fromEntries(fields.map(field => [field, { type: 'string' }])) });
}

export async function perform({ id, target, engine, site, goal, plan, data, schema, extractPage, store, ask, bindingAsk = ask, diagnostics, replay, task, labels, required }) {
  const total = clock();
  const path = [];
  const proof = [];
  const needs = [];
  const needDetails = [];
  const steps = [];
  const plans = [];
  const cache = [];
  let modelCalls = 0;
  let cap;
  let nav;
  let result;
  let stop;
  let gate;
  let error;
  let errorCode;
  let changedAt;
  let plainStepWrites;
  let partial = false;
  const counted = model => model && (async (prompt, requested, request) => {
    if (modelCalls >= maxGoalModelCalls) {
      cap = `maxGoalModelCalls is ${maxGoalModelCalls} for goal ${JSON.stringify(goal)}`;
      throw Error(cap);
    }
    modelCalls++;
    return model(prompt, requested, request);
  });
  const boundAsk = counted(ask);
  const bindModel = counted(bindingAsk);
  const fillGoal = fillsGoal(plan, goal);
  const supplied = labels && new Map(Object.entries(data).map(([label, value]) => [clean(label).toLowerCase(), value]));
  const explicitAnswer = supplied && ((field, fields) => {
    const name = clean(field.label).toLowerCase();
    if (field.rule || !field.visible || field.kind === 'file' || name !== clean(field.question).toLowerCase() ||
        fields.filter(candidate => clean(candidate.label).toLowerCase() === name).length !== 1) return;
    const key = name === 'full name' && !supplied.has(name) ? 'name' : name;
    return supplied.has(key) ? { value: supplied.get(key) } : undefined;
  });
  try {
    const directGoal = plan.general && (fillGoal || schema && !/\b(?:open|find|reach|navigate)\b/i.test(goal));
    nav = await navigate({ target, url: site.url, goal, plan, store, ask: boundAsk, diagnostics, replay, signal: task?.signal,
      destination: task ? compiled => compiled.hasApplication || compiled.editable && Boolean(finalControl(
        [], compiled.nodes)) : directGoal ? compiled => !fillGoal || compiled.editable : undefined });
    const firstPage = nav.pages[0];
    if (firstPage?.view) path.push({ op: 'open', url: firstPage.url,
      proof: { heading: firstPage.view.heading, httpStatus: firstPage.httpStatus, kind: firstPage.kind } });
    for (const [index, page] of nav.pages.entries()) {
      const leg = nav.path[index];
      if (leg) {
        const verified = Boolean(leg.to);
        path.push({ op: 'navigate', from: leg.fromUrl, to: leg.toUrl, source: leg.source,
          proof: { ...leg.action, verified } });
      }
      steps.push({ phase: 'navigate', view: page.view, timing: page.compile ?? page.load,
        actions: leg ? [{ ...leg.action, source: leg.source, verified: Boolean(leg.to), onPage: leg.toUrl }] : [] });
    }
    if (!nav.reached) {
      error = nav.error;
      errorCode = nav.errorCode;
      gate = nav.gate;
    } else if (fillGoal) {
      let url = nav.view.url;
      const visited = new Set();
      for (let page = 1; page <= maxFormSteps; page++) {
        const session = await engine.prepare(describeUrl(url), target, id, { status: nav.pages.at(-1).httpStatus, url });
        if (session.error || session.gate && session.gate !== 'form unavailable') {
          error = session.error;
          gate = session.gate;
          break;
        }
        const before = compilePage(session.observed, url);
        const step = before.nodes.find(node => 'data-fc-step' in node.attrs)?.attrs.id ?? page;
        if (visited.has(step)) throw Error('The form repeated a declared step');
        visited.add(step);
        task?.signal.throwIfAborted();
        const fill = await engine.fill(session, data, { model: (page === 1 ? bindModel : boundAsk) ?? null, onStep: entry => steps.push(entry),
          explicitAnswer: explicitAnswer || undefined,
          ...(task && taskFieldAnswers(task.answers, step, task.questionVersion, task.answerBank, { role: task.role, profile: data })) });
        const fields = task ? fill.proof : fill.proof.filter(field => field.asked !== undefined || field.required);
        if (fill.cache) cache.push({ step, ...fill.cache });
        if (fill.plan && fill.result?.suppliedComplete) plans.push(fill.plan);
        proof.push(...fields.map(field => ({ step, ...field })));
        needs.push(...fill.needs.map(field => ({ step, field })));
        needDetails.push(...fill.needDetails.map(need => ({ step, ...need })));
        partial ||= fields.some(field => field.asked !== undefined && !field.match);
        if (fields.length) path.push({ op: 'fill', step, proof: fields });
        if (fill.error || cap) { error = cap ?? fill.error; break; }
        const compiled = compilePage(session.observed, url);
        const declared = declaredStep(compiled);
        const control = finalControl(session.controls.filter(control => !plainStep(control)), session.observed.nodes);
        const choices = control && session.controls.filter(candidate => candidate.form === control.form && candidate.node.frame === control.node.frame);
        const plain = (choices || session.controls).map(plainStep).filter(Boolean);
        const continuation = declared ?? (plain.length === 1 ? plain[0] : undefined);
        if (continuation) {
          if (needDetails.some(need => need.required) || partial) break;
          if (page >= maxFormSteps || visited.has(continuation.to)) throw Error('The form reached its continuation limit');
          const audit = await target.navigationAudit();
          if (continuation.plain) plainStepWrites ??= { count: audit.writeAttempts, step, label: continuation.label };
          else changedAt ??= audit.frozenAttempts;
          const attempt = await measured(() => target.continueStep(continuation));
          const { control: _control, ...destination } = continuation;
          const action = { op: 'continue', id: continuation.node.backendNodeId, ...destination, ...attempt.value,
            error: attempt.error ?? attempt.value?.error };
          path.push(action);
          steps.push({ phase: 'continue', view: compiled.view, actions: [action], timing: attempt.timing });
          if (action.need) {
            needs.push({ step, field: continuation.label });
            needDetails.push({ step, field: continuation.label, question: action.need, kind: 'step_approval', required: true });
            break;
          }
          if (!action.verified) { error = action.error; break; }
          if (action.url && action.url.split('#')[0] !== url.split('#')[0]) {
            const compiled = compilePage(await target.snapshot(false), action.url);
            nav.visits.push({ url: action.url.split('#')[0], title: compiled.view.title ?? '', label: continuation.label });
          }
          url = action.url ?? url;
          continue;
        }
        if (control) {
          stop = { url, step, label: control.label, id: control.id, node: { backendNodeId: control.node.backend, frame: control.node.frame },
            verified: true };
          path.push({ op: 'stop', proof: stop });
          steps.push({ phase: 'stop', view: compiled.view, actions: [{ op: 'stop', id: control.id, onPage: control.label, verified: true }] });
          if (schema) result = await extractPage({ compiled, observed: session.observed, controls: session.controls }, schema, boundAsk);
        } else if (!needs.length && !partial) {
          error = 'No unambiguous next step or final submit control is visible';
        }
        break;
      }
    } else if (schema) {
      const observed = await target.snapshot(false);
      result = await extractPage({ compiled: compilePage(observed, nav.view.url), observed, controls: infer(observed, new Map()) }, schema, boundAsk);
    }
    if (result) {
      path.push({ op: 'extract', url: result.url, proof: result.proof });
      steps.push({ phase: 'extract', view: { text: JSON.stringify(result.data, null, 2) }, timing: result.timings.extract,
        actions: result.proof.map(row => ({ op: 'extract', id: row.node.backendNodeId, onPage: row.text, verified: true })) });
      if (!result.valid) error = result.model?.error ?? 'The extracted values do not satisfy the schema';
    }
  } catch (cause) {
    error = String(cause);
    errorCode = cause.code;
  }
  const safety = await target.navigationAudit().catch(error => ({ verified: false, error: String(error) }));
  if (plainStepWrites && safety.writeAttempts > plainStepWrites.count && !needDetails.some(need => need.kind === 'step_approval')) {
    const { step, label } = plainStepWrites;
    needs.push({ step, field: label });
    needDetails.push({ step, field: label, question: stepSaveNeed, kind: 'step_approval', required: true });
    stop = undefined;
    error = undefined;
  }
  if (changedAt !== undefined && safety.frozenAttempts > changedAt && !error) {
    error = 'The form attempted a network request after a continuation';
  }
  error = cap ?? error ?? (!safety.verified ? 'Browser safety could not be verified' : undefined);
  if (required && !error && !gate && !needs.length && !partial) {
    const missed = checkVisits(required, nav?.visits ?? []);
    if (missed) { error = missed.message; errorCode = missed.code; }
  }
  const status = error ? 'error' : gate ? 'gated' : partial ? 'partial' : needs.length ? 'needs' : 'passed';
  const timings = { total: total(), navigate: nav?.timings.total, network: nav?.timings.network, extract: result?.timings.extract };
  return { response: { runId: id, status, url: site.url, goal, stopAt: 'submit', stop, path, proof, needs, needDetails, result, timings,
    visits: nav?.visits ?? [],
    safety, modelCalls, cache, navigationCache: nav?.map?.matched ?? 0,
    extractionCache: result?.cache === 'hit', gate, error, errorCode }, steps, plans: stop ? plans : [], edges: nav?.edges ?? [], terminal: nav?.terminal };
}
