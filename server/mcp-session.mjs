import { mcpDiff, mcpView } from '../src/mcp-view.mjs';
import { actionOps } from '../src/mcp-ops.mjs';
import { search } from '../src/page-view.mjs';
import { clean } from '../src/observe.mjs';
import { clock, measured } from '../src/timing.mjs';
import { describeUrl } from './engine.mjs';
import { declaredStep, plainStep } from './perform.mjs';
import { runBrowserCode } from './mcp-code.mjs';
import { executeProgram } from './mcp-execute.mjs';
import { badRequest } from './errors.mjs';
import { setTimeout as delay } from 'node:timers/promises';

const typed = new Set(['fill', 'choose', 'check', 'upload', 'date']);

export async function interact(session, engine, verb, input, trace) {
  const browser = session.target.browser;
  if (!browser) throw badRequest('Open a Hopper MCP browser session first.');
  const start = clock();
  const executing = verb === 'execute';
  if (executing) browser.requireDry();
  let snapshot;
  let view;
  function current(full = false) {
    if (full) return mcpView(session.observed, session.controls, browser.url(), '', { detail: 'full' });
    if (snapshot !== session.observed || view?.url !== browser.url()) {
      snapshot = session.observed;
      view = mcpView(snapshot, session.controls, browser.url(), '');
    }
    return view;
  }
  const refresh = () => engine.observe(session);
  await refresh();
  const before = current();
  if (input.replayUrl !== undefined && input.replayUrl !== before.url) throw badRequest('Open the replay plan starting URL first.');
  const auditBefore = await engine.audit(session);
  if (!auditBefore.verified) throw badRequest('Browser guard could not be verified. Open a new session.');
  const receipts = [];
  const needs = [];

  function actionNeed(proof, label) {
    if (proof?.need && !needs.some(item => item.question === proof.need)) {
      needs.push({ field: proof.label || label || 'Control', question: proof.need, kind: 'action_approval' });
    }
    return proof;
  }

  async function landed(landing) {
    if (!landing) return;
    session.navigation = landing;
    session.entry = describeUrl(landing.url);
    await refresh();
    session.gate = await engine.gate(session);
    if (session.gate && session.gate !== 'form unavailable') throw Error('Page gated: ' + session.gate);
    if (session.target.benchmark) await browser.recordVisit(landing);
  }

  async function act(action, scripted = false) {
    if (!action || typeof action !== 'object' || !actionOps.includes(action.op) || (scripted && !executing && action.op === 'upload')) {
      throw Error('Unsupported browser action');
    }
    if (session.gate && session.gate !== 'form unavailable') throw Error('Page is gated');
    const { op, id, value, key, label } = action;
    const view = current();
    let { ref } = action;
    if (label !== undefined) {
      if (ref !== undefined || id !== undefined || typeof label !== 'string' || !label.trim() || label.length > 200) {
        throw Error('Provide one visible label or reference');
      }
      const normalize = value => clean(value).replace(/[\s:*]+$/, '').toLowerCase();
      const wanted = normalize(label);
      const canTarget = entry => {
        if (op === 'follow') return entry.kind === (value === undefined ? 'link' : 'control');
        if (typed.has(op)) return entry.kind === 'control' && (op !== 'upload' || entry.controlKind === 'file');
        if (op === 'click') return ['control', 'link', 'button', 'canvas'].includes(entry.kind);
        return true;
      };
      const sameName = [...view.entries].filter(([, entry]) => normalize(entry.label ?? entry.text) === wanted);
      const named = sameName.filter(([, entry]) => canTarget(entry));
      if (!named.length) {
        for (const field of session.controls) {
          if (field.visible && field.own && normalize(field.own) === wanted) {
            const ref = 'n' + field.node.backend;
            const entry = view.entries.get(ref);
            if (entry && canTarget(entry)) named.push([ref, entry]);
          }
        }
      }
      if (op === 'follow' && !named.length && sameName.some(([, entry]) => entry.kind === 'control' || entry.kind === 'button')) {
        throw Error('Use click for the ' + label + ' button, then follow the revealed link.');
      }
      const fields = named.filter(([, entry]) => entry.kind === 'control');
      if (op === 'read' && fields.length === 1) named.splice(0, named.length, fields[0]);
      if (op === 'choose' && named.length > 1) {
        const choices = fields.filter(([, entry]) => ['dropdown', 'choice'].includes(entry.controlKind));
        if (choices.length === 1) named.splice(0, named.length, choices[0]);
      }
      if (op === 'follow' && value === undefined && named.length > 1) {
        const href = named[0][1].href;
        if (href && named.every(([, entry]) => !entry.guarded && entry.href === href)) named.length = 1;
      }
      if (named.length !== 1) throw Error('Select a unique visible label: ' + label);
      ref = named[0][0];
    }
    const control = session.controls.find(c => c.visible && (id === c.id || ref === 'n' + c.node.backend));
    const node = ref === undefined ? control?.node : view.nodes.get(ref);
    if ((ref !== undefined || id !== undefined) && !node) throw Error('Target is unavailable. Refresh the page view.');
    if (op === 'read' && ref === undefined && !control) {
      return typeof value === 'string' && value.trim() ? view.focused(value) : { text: view.text };
    }
    if (op === 'read') return view.read(ref ?? 'n' + control.node.backend);
    if (typed.has(op) || op === 'type' && control && ['text', 'textarea', 'textbox'].includes(control.kind)) {
      if (!control || control.commit || control.node !== node) throw Error('Select an editable control');
      const resolved = ['fill', 'type'].includes(op) && control.node.attrs.type === 'date' ? 'date' : op === 'type' ? 'fill' : op;
      const uploadKey = key ?? (String(value).endsWith('.pdf') ? 'resume' : 'photo');
      if (op === 'type' && typeof value !== 'string') throw Error('Provide text to type');
      const asked = op === 'type' ? String(control.value ?? '') + value : value;
      const { receipts: [receipt] } = await engine.act(session, [{ op: resolved, id: control.id, value: asked,
        ...(resolved === 'upload' && { key: uploadKey }) }]);
      const { diff, timing, ...proof } = receipt;
      if (op === 'upload' && proof.file?.inputRetained && proof.file.files?.length === 1 && proof.file.files[0].name === asked) {
        return { ...proof, verified: true, verification: 'local file selection' };
      }
      return proof;
    }
    if (op === 'click' && node && !session.target.benchmark) {
      const continuation = Object.hasOwn(node.attrs, 'data-fc-continue') ?
        declaredStep({ nodes: session.observed.nodes.filter(n => n.visible) }) : plainStep(control);
      if (continuation) {
        if (continuation.node.backendNodeId !== node.backend) throw Error('Invalid continuation control');
        const result = await session.target.continueStep(continuation);
        if (result.need) needs.push({ field: continuation.label, question: result.need, kind: 'step_approval' });
        if (result.url) {
          const landing = { url: result.url };
          await landed(landing);
          if (result.verified) await browser.recordVisit(landing, continuation.label);
        }
        return result;
      }
    }
    if (op === 'follow' && value !== undefined &&
        !(node && search(node, new URL(view.url)))) {
      throw Error('Select a read-only search control');
    }
    const previous = browser.url();
    const { landing = benchmarkLanding(previous), ...proof } = await browser.primitive(action, node);
    await landed(landing);
    return actionNeed({ ...(landing && { url: landing.url, status: landing.status,
      ...(['goto', 'follow', 'back', 'forward'].includes(op) && { verified: true }) }), ...proof }, label);
  }

  function benchmarkLanding(previous) {
    if (session.target.benchmark && previous !== browser.url()) return { url: browser.url() };
  }

  async function scriptCall(command, ...args) {
    if (executing && guardStop) throw guardStop;
    if (needs.length) throw Error(needs[0].question);
    if (command === 'title') return browser.title();
    if (command === 'load') return browser.waitForLoad(args[0]);
    if (command === 'pause' && Number.isInteger(args[0]) && args[0] >= 0 && args[0] <= 2000) return delay(args[0]);
    if (session.gate && session.gate !== 'form unavailable') throw Error('Page is gated');
    if (command === 'act') {
      const proof = await act(args[0], true);
      receipts.push({ op: args[0].op, ...proof });
      if (executing && !['read', 'wait_for', 'select_text'].includes(args[0].op) && proof.verified !== false) {
        await browser.settle();
      }
      await refresh();
      if (proof.verified === false) throw Object.assign(Error(proof.need ?? proof.error ?? 'Hopper could not verify the action.'),
        { saw: proof.onPage ?? proof, expected: args[0].value ?? { verified: true } });
      return proof;
    }
    if (command === 'locator') {
      const previous = browser.url();
      const result = await browser.locatorOperation(...args);
      const landing = result?.landing ?? benchmarkLanding(previous);
      if (landing) {
        await landed(landing);
        receipts.push({ op: 'follow', url: landing.url, status: landing.status });
        return landing.url;
      }
      if (result && Object.hasOwn(result, 'verified')) {
        receipts.push({ op: args[1], ...actionNeed(result) });
        if (!result.verified) throw Error(result.need ?? 'Hopper could not verify the action.');
      }
      if (executing && ['click', 'hover', 'fill', 'selectOption', 'check', 'uncheck'].includes(args[1])) {
        await browser.settle();
        await refresh();
      }
      return result;
    }
    throw Error('Unknown script browser call');
  }

  let data;
  let program;
  let requests;
  let guardStop;
  if (verb === 'act') {
    for (const action of input.actions) {
      const result = await measured(() => act(action));
      const observed = await measured(refresh);
      receipts.push({ op: action?.op, ref: action?.ref, id: action?.id,
        ...result.value, verified: !result.error && !observed.error && result.value?.verified !== false,
        error: result.error ?? observed.error ?? result.value?.error,
        timing: { dispatch: result.timing, observe: observed.timing } });
      if (receipts.at(-1).verified === false) break;
    }
  } else if (executing) {
    const capture = browser.captureRequests();
    try {
      program = await executeProgram({ code: input.code, browser, current, refresh, controls: () => session.controls, scriptCall,
        audit: async () => {
          const audit = await engine.audit(session);
          if (!audit.verified || audit.writesReleased > auditBefore.writesReleased ||
              session.target.benchmark && audit.writeAttempts > auditBefore.writeAttempts ||
              audit.blockedClicks > auditBefore.blockedClicks || audit.blockedFormSubmits > auditBefore.blockedFormSubmits) {
            guardStop = Error('The browser guard refused the action');
            throw guardStop;
          }
        } });
      data = program.result;
      if (program.failed) receipts.push({ op: verb, ...program.failed, verified: false });
      await refresh();
    } finally {
      requests = capture();
    }
  } else {
    const result = await measured(() => verb === 'code' ? runBrowserCode(input.code, scriptCall, () => ({
      url: browser.url(), viewport: browser.viewport(),
    })) :
      verb === 'screenshot' ? browser.screenshot(input) : browser.point(input));
    data = result.value;
    if (result.error) receipts.push({ op: verb, verified: false, error: result.error });
    await refresh();
  }
  const after = current();
  const safety = await engine.audit(session);
  const guard = { safetyVerified: safety.verified, writesReleased: safety.writesReleased - auditBefore.writesReleased,
    blockedClicks: safety.blockedClicks - auditBefore.blockedClicks,
    blockedFormSubmits: safety.blockedFormSubmits - auditBefore.blockedFormSubmits,
    blockedRequests: Object.fromEntries(Object.entries(safety.blocked).filter(([key, count]) => count > (auditBefore.blocked[key] ?? 0))
      .map(([key, count]) => [key, count - (auditBefore.blocked[key] ?? 0)])) };
  const visits = browser.visits();
  const failed = !safety.verified || guard.blockedFormSubmits > 0 || guard.blockedClicks > 0 || needs.length > 0 ||
    (executing && (guardStop || guard.writesReleased > 0)) ||
    receipts.some(r => r.verified === false);
  const result = { receipts, needs, guard, diff: mcpDiff(before, after),
    view: executing ? failed ? current(true).text : '' : after.changed(before) || (failed ? after.text : ''),
    url: after.url, result: data, visits, failed,
    ...(executing && { statements: program.statements, failure: program.failed, assertions: program.assertions,
      requests, startUrl: before.url }),
    timing: start() };
  if (verb === 'act' || verb === 'code' || executing) {
    await trace({ phase: verb, view: { url: after.url, text: after.text }, actions: receipts,
      visited: visits.map(({ url, title }) => ({ url, title })), diff: result.diff, timing: result.timing,
      ...(executing && { statements: program.statements, requests }) });
  }
  return { ...result, safety };
}
