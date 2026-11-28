import { mcpDiff, mcpView } from '../src/mcp-view.mjs';
import { actionOps } from '../src/mcp-ops.mjs';
import { compilePage } from '../src/page-view.mjs';
import { clock, measured } from '../src/timing.mjs';
import { describeUrl } from './engine.mjs';
import { declaredStep, plainStep } from './perform.mjs';
import { runBrowserCode } from './mcp-code.mjs';
import { badRequest } from './errors.mjs';
import { setTimeout as delay } from 'node:timers/promises';

const typed = new Set(['fill', 'choose', 'check', 'upload', 'date']);

export async function interact(session, engine, verb, input, trace) {
  const browser = session.target.browser;
  if (!browser) throw badRequest('Open a Hopper MCP browser session first.');
  const start = clock();
  const current = () => mcpView(session.observed, session.controls, browser.url(), '');
  const refresh = () => engine.observe(session);
  await refresh();
  const before = current();
  const auditBefore = await engine.audit(session);
  if (!auditBefore.verified) throw badRequest('Browser guard could not be verified. Open a new session.');
  const receipts = [];
  const needs = [];

  async function landed(landing) {
    if (!landing) return;
    session.navigation = landing;
    session.entry = describeUrl(landing.url);
    await refresh();
    session.gate = await engine.gate(session);
    if (session.gate && session.gate !== 'form unavailable') throw Error('Page gated: ' + session.gate);
  }

  async function act(action, scripted = false) {
    if (!action || typeof action !== 'object' || !actionOps.includes(action.op) || (scripted && action.op === 'upload')) {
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
      const wanted = label.trim().toLowerCase();
      const named = [...view.entries].filter(([, entry]) => (entry.label ?? entry.text).trim().toLowerCase() === wanted);
      const matching = op === 'follow' ? named.filter(([, entry]) => entry.kind === (value === undefined ? 'link' : 'control')) : named;
      if (op === 'follow' && !matching.length && named.some(([, entry]) => entry.kind === 'control' || entry.kind === 'button')) {
        throw Error('Use click for the ' + label + ' button, then follow the revealed link.');
      }
      const fields = matching.filter(([, entry]) => entry.kind === 'control');
      if (op === 'read' && fields.length === 1) matching.splice(0, matching.length, fields[0]);
      if (matching.length !== 1) throw Error('Select a unique visible label: ' + label);
      ref = matching[0][0];
    }
    const control = session.controls.find(c => c.visible && (id === c.id || ref === 'n' + c.node.backend));
    const node = ref === undefined ? control?.node : view.nodes.get(ref);
    if ((ref !== undefined || id !== undefined) && !node) throw Error('Target is unavailable. Refresh the page view.');
    if (op === 'read' && ref === undefined && !control) return { text: view.text };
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
    if (op === 'click' && node) {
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
        !compilePage(session.observed, view.url).actions.some(a => a.op === 'search' && a.node === node)) {
      throw Error('Select a read-only search control');
    }
    const { landing, ...proof } = await browser.primitive(action, node);
    await landed(landing);
    return { ...(landing && { url: landing.url, status: landing.status }), ...proof };
  }

  async function scriptCall(command, ...args) {
    if (needs.length) throw Error(needs[0].question);
    if (command === 'title') return browser.title();
    if (command === 'load') return browser.waitForLoad(args[0]);
    if (command === 'pause' && Number.isInteger(args[0]) && args[0] >= 0 && args[0] <= 2000) return delay(args[0]);
    if (session.gate && session.gate !== 'form unavailable') throw Error('Page is gated');
    if (command === 'act') {
      const proof = await act(args[0], true);
      receipts.push({ op: args[0].op, ...proof });
      await refresh();
      return proof;
    }
    if (command === 'locator') {
      const result = await browser.locatorOperation(...args);
      const landing = result?.landing;
      if (landing) {
        await landed(landing);
        receipts.push({ op: 'follow', url: landing.url, status: landing.status });
        return landing.url;
      }
      if (result && Object.hasOwn(result, 'verified')) receipts.push({ op: args[1], ...result });
      return result;
    }
    throw Error('Unknown script browser call');
  }

  let data;
  if (verb === 'act') {
    for (const action of input.actions) {
      const result = await measured(() => act(action));
      receipts.push({ op: action?.op, ref: action?.ref, id: action?.id,
        ...result.value, verified: !result.error && result.value?.verified !== false,
        error: result.error ?? result.value?.error });
      await refresh();
      if (receipts.at(-1).verified === false) break;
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
  const failed = !safety.verified || guard.blockedFormSubmits > 0 || guard.blockedClicks > 0 || receipts.some(r => r.verified === false);
  const result = { receipts, needs, guard, diff: mcpDiff(before, after), view: after.changed(before) || (failed ? after.text : ''),
    url: after.url, result: data, visits, failed,
    timing: start() };
  if (verb === 'act' || verb === 'code') {
    await trace({ phase: verb, view: { url: after.url, text: after.text }, actions: receipts,
      visited: visits.map(({ url, title }) => ({ url, title })), diff: result.diff, timing: result.timing });
  }
  return { ...result, safety };
}
