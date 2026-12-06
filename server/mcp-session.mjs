import { mcpDiff, mcpView } from '../src/mcp-view.mjs';
import { actionOps } from '../src/mcp-ops.mjs';
import { search } from '../src/page-view.mjs';
import { accessibility, clean, parents } from '../src/observe.mjs';
import { labelError, refOf, targetHint, targetName, unavailable } from '../src/mcp-targets.mjs';
import { clock, measured } from '../src/timing.mjs';
import { describeUrl, operation } from './engine.mjs';
import { declaredStep, plainStep } from './perform.mjs';
import { codeError, locatorAssertions, runBrowserCode } from './mcp-code.mjs';
import { executeProgram } from './mcp-execute.mjs';
import { verifyCompletion } from './mcp-finish.mjs';
import { choosePicker, customPicker } from './mcp-picker.mjs';
import { reorder } from './mcp-widgets.mjs';
import { attachedBrowser } from './mcp-attached.mjs';
import { locatorEdits } from './mcp-locator.mjs';
import { validPostingFile } from './posting-files.mjs';
import { badRequest } from './errors.mjs';
import { setTimeout as delay } from 'node:timers/promises';

const typed = new Set(['fill', 'choose', 'check', 'upload', 'date']);

export async function interact(session, engine, verb, input, trace) {
  const attached = session.target.attached && ['execute', 'finish'].includes(verb);
  const browser = session.target.browser ?? (attached && attachedBrowser(session, { refresh: () => refresh(), describe: prepareTargets }));
  if (!browser) throw badRequest('Open a Hopper MCP browser session first.');
  const start = clock();
  const executing = verb === 'execute';
  if (executing) browser.requireDry?.();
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
  let described;
  async function prepareTargets() {
    const seen = session.observed;
    if (described === seen) return;
    const names = await accessibility(seen);
    for (const node of seen.nodes) node.programAccessibility = names.get(node.session)?.get(node.backend);
    described = seen;
  }
  await refresh();
  const before = current();
  if (input.replayUrl !== undefined && input.replayUrl !== before.url &&
      (!input.rebase || new URL(input.replayUrl).origin !== new URL(before.url).origin)) {
    throw badRequest('Open the saved starting URL or pass rebase for a revised URL on the same origin.');
  }
  const auditBefore = await engine.audit(session);
  if (verb === 'finish') {
    const result = await verifyCompletion(session, input, auditBefore, browser);
    await trace({ phase: verb, view: { url: before.url, text: before.text }, actions: [], completion: result, timing: start() });
    return { result, url: before.url, visits: browser.visits(), receipts: [], needs: [], timing: start(), safety: auditBefore };
  }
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

  function explainCover(backend, label) {
    const view = current();
    const covering = session.observed.nodes.find(node => node.backend === backend);
    const explicit = covering && view.entries.get(refOf(covering));
    const ancestors = covering && [...parents(covering)];
    const dialog = ancestors?.find(node => node.attrs.role === 'dialog' || node.tag === 'dialog' || node.attrs['aria-modal'] === 'true');
    const controls = [...view.entries].filter(([, entry]) => ['button', 'control'].includes(entry.kind));
    const close = controls.find(([, entry]) => /^(?:close|dismiss|cancel|hide)(?:\b|$)/i.test(clean(entry.label ?? entry.text)) &&
      [...parents(entry.node)].some(parent => parent === (dialog ?? covering)));
    const name = explicit ? targetHint(refOf(covering), explicit) :
      (covering ? refOf(covering) + ' ' : '') + label;
    const remedy = close ? 'Click ' + targetHint(...close) + '. Next call: await page.getByRef("' + close[0] + '").click().' : dialog ?
      'Press Escape to close the dialog or use hopper_see to find its dismissal control.' :
      'Dismiss the overlay or scroll the target away from it, then retry.';
    return 'Covered by ' + name + '. ' + remedy;
  }

  async function act(action, scripted = false, step) {
    if (!action || typeof action !== 'object' || !actionOps.includes(action.op) || (scripted && !executing && action.op === 'upload')) {
      throw Error('Use a supported operation: ' + actionOps.join(', ') + '.');
    }
    if (session.gate && session.gate !== 'form unavailable') throw Error('Page is gated');
    const view = current();
    const query = Object.fromEntries(['id', 'ref', 'label'].filter(key => action[key] !== undefined).map(key => [key, action[key]]));
    const singular = Object.keys(query).length === 1;
    const rebound = singular && await step?.resolve(view, query);
    if (rebound) {
      const { label, id, ...rest } = action;
      action = { ...rest, ref: refOf(rebound) };
    }
    if (step && typeof action.toRef === 'string') {
      const destination = { ref: action.toRef };
      const resolved = await step.resolve(view, destination, 'to');
      if (resolved) action = { ...action, toRef: refOf(resolved) };
      else await step.observe(view, view.nodes.get(action.toRef), destination, 'to');
    }
    const { op, value, key, label } = action;
    let { id, ref } = action;
    if (id === undefined && typeof ref === 'string' && /^\d+$/.test(ref)) {
      if (session.controls.some(field => field.visible && field.id === Number(ref))) {
        id = Number(ref);
        ref = undefined;
      } else ref = 'n' + ref;
    }
    if (label !== undefined) {
      if (ref !== undefined || id !== undefined || typeof label !== 'string' || !label.trim() || label.length > 200) {
        throw Error('Provide one visible label or reference');
      }
      const wanted = targetName(label);
      const canTarget = entry => {
        if (op === 'follow') return entry.kind === (value === undefined ? 'link' : 'control');
        if (typed.has(op)) return entry.kind === 'control' && (op !== 'upload' || entry.controlKind === 'file');
        if (op === 'click') return ['control', 'link', 'button', 'canvas'].includes(entry.kind);
        return true;
      };
      const sameName = [...view.entries].filter(([, entry]) => targetName(entry.label ?? entry.text) === wanted);
      const named = sameName.filter(([, entry]) => canTarget(entry));
      if (!named.length) {
        for (const field of session.controls) {
          if (field.visible && field.own && targetName(field.own) === wanted) {
            const ref = refOf(field.node);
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
      if (named.length !== 1) throw labelError(view, named, label, action);
      ref = named[0][0];
    }
    const control = session.controls.find(c => c.visible && (id === c.id || ref === refOf(c.node)));
    const node = ref === undefined ? control?.node : view.nodes.get(ref);
    if ((ref !== undefined || id !== undefined) && !node) throw unavailable(view, session.mcpTargets, ref, id);
    if (singular && !rebound) await step?.observe(view, node, query);
    const reResolved = node?.mcpRebound && (action.ref !== undefined || action.id !== undefined) ?
      { reResolved: { ref: refOf(node), id: node.mcpId, label: control?.label } } : {};
    if (op === 'read' && ref === undefined && !control) {
      return typeof value === 'string' && value.trim() ? view.focused(value) : { text: view.text };
    }
    if (op === 'read') return { ...view.read(ref ?? refOf(control.node)), ...reResolved,
      ...(control && ['text', 'textarea', 'dropdown', 'toggle', 'choice'].includes(control.kind) &&
        { value: await browser.readField(node) }) };
    if (attached && ['rich_text', 'reorder'].includes(op)) throw Error('Use typed form actions in an attached tab.');
    if (op === 'rich_text') {
      if (!node || !control || control.commit) throw Error('Use the ref of a visible editable rich-text field.');
      return { ...await browser.richText(node, value, action.suffix), ...reResolved };
    }
    if (op === 'reorder') {
      return { ...await reorder({ action, node, browser, refresh, current, explainCover }), ...reResolved };
    }
    if (!attached && op === 'choose' && control && !control.commit && customPicker(control, session.entry.family)) {
      const proof = await choosePicker({ browser, field: control, value, controls: () => session.controls,
        observed: () => session.observed, refresh, explainCover });
      return actionNeed({ ...proof, ...reResolved }, control.label);
    }
    if (typed.has(op) || op === 'type' && control && ['text', 'textarea', 'textbox'].includes(control.kind)) {
      if (!control || control.commit || control.node !== node) throw Error('Use the ref of a visible editable field with ' + op + '.');
      const resolved = ['fill', 'type'].includes(op) && operation(control) === 'date' ? 'date' : op === 'type' ? 'fill' : op;
      const uploadKey = key ?? (String(value).endsWith('.pdf') ? 'resume' : 'photo');
      if (op === 'type' && typeof value !== 'string') throw Error('Provide text to type');
      const asked = op === 'type' ? String(control.value ?? '') + value : value;
      const { receipts: [receipt] } = await engine.act(session, [{ op: resolved, id: control.id, value: asked,
        ...(resolved === 'upload' && { key: uploadKey }) }], undefined, { interactive: true });
      const { diff, timing, ...proof } = receipt;
      if (proof.error) return { ...proof, ...reResolved, verified: false };
      if (op === 'upload' && proof.file?.inputRetained && proof.file.files?.length === 1 && proof.file.files[0].name === asked) {
        return { ...proof, ...reResolved, verified: true, verification: 'local file selection' };
      }
      return { ...proof, ...reResolved };
    }
    if (op === 'click' && node && !session.target.benchmark && !attached) {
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
        return { ...result, ...reResolved };
      }
    }
    if (op === 'follow' && value !== undefined &&
        !(node && search(node, new URL(view.url)))) {
      throw Error('Select a read-only search control');
    }
    const previous = browser.url();
    const { landing = benchmarkLanding(previous), ...proof } = await browser.primitive(action, node, explainCover);
    await landed(landing);
    return actionNeed({ ...(landing && { url: landing.url, status: landing.status,
      ...(['goto', 'follow', 'back', 'forward'].includes(op) && { verified: true }) }), ...proof, ...reResolved }, label);
  }

  function benchmarkLanding(previous) {
    if (session.target.benchmark && previous !== browser.url()) return { url: browser.url() };
  }

  async function locatorAction(node, method, arg, destination) {
    const ref = refOf(node);
    const control = session.controls.find(field => field.visible && field.node === node);
    const action = { ref };
    if (method === 'setInputFiles') {
      if (!executing) throw Error('Use hopper_execute to select an approved local file.');
      const value = Array.isArray(arg) && arg.length === 1 ? arg[0] : arg;
      if (typeof value !== 'string' || !(attached ? validPostingFile(value) : /^[\w.-]{1,120}$/.test(value))) throw Error('Supply one approved fixture filename.');
      return act({ ...action, op: 'upload', value }, true);
    }
    if (method === 'selectOption') {
      let value = typeof arg === 'string' ? arg : arg?.label ?? arg?.value;
      if (node.tag === 'select' && (typeof value === 'string' || Number.isSafeInteger(arg?.index))) {
        const { matches, available } = await browser.nativeOption(node, arg);
        if (matches.length !== 1) throw Object.assign(Error('Select one option on ' + ref + '. Options: ' + available.join(', ')), { saw: available });
        [value] = matches;
      }
      return act({ ...action, op: 'choose', value }, true);
    }
    if (method === 'fill') {
      if (typeof arg !== 'string' || arg.length > 1200) throw Error('Provide text of up to 1200 characters.');
      if (node.tag === 'input' && customPicker(control, session.entry.family) && !Object.hasOwn(node.attrs, 'readonly')) {
        return browser.typePicker(node, arg);
      }
      const proof = await act({ ...action, op: control?.kind === 'dropdown' ? 'choose' : 'fill', value: arg }, true);
      const typedCalendar = node.tag === 'input' && [...parents(node)].slice(0, 3).some(parent =>
        /(?:^|\s)react-datepicker__input-container(?:\s|$)/.test(parent.attrs.class ?? ''));
      if (attached || !typedCalendar || !proof.verified) return proof;
      const live = current().nodes.get(ref);
      if (!live) throw unavailable(current(), session.mcpTargets, ref);
      return { ...proof, ...await browser.commitDateText(live, arg) };
    }
    if (method === 'fillRichText') return act({ ...action, op: 'rich_text', value: arg?.bold, suffix: arg?.suffix }, true);
    if (method === 'dragTo') {
      const to = await destination(arg?.to);
      return act({ ...action, op: 'reorder', toRef: refOf(to), value: arg?.placement ?? 'at' }, true);
    }
    if (method === 'check' || method === 'uncheck') {
      const value = method === 'check';
      if (control?.kind === 'toggle') return act({ ...action, op: 'check', value }, true);
      const before = await browser.checked(node);
      if (before === value) return { verified: true, alreadyPresent: true, onPage: before };
      const proof = await act({ ...action, op: 'click' }, true);
      if (proof.verified === false) return proof;
      await refresh();
      const live = current().nodes.get(ref);
      const checked = live && await browser.checked(live);
      return { ...proof, verified: checked === value, onPage: checked };
    }
    return act({ ...action, op: method, ...(method === 'press' && { key: arg }) }, true);
  }

  const locatorContext = {
    current,
    legacy: !executing,
    unavailable: (ref, method, arg) => unavailable(current(), session.mcpTargets, ref, undefined, { method, arg }),
    ...(executing && { action: locatorAction }),
    fieldValue: node => browser.inputValue(node),
  };

  const scriptCall = (command, ...args) => callScript(undefined, command, ...args);
  const programCall = (command, ...args) => {
    const step = args.pop();
    return callScript(step, command, ...args);
  };

  async function callScript(step, command, ...args) {
    if (executing && guardStop) throw guardStop;
    if (needs.length) throw Error(needs[0].question);
    if (command === 'title') return browser.title();
    if (command === 'load') return browser.waitForLoad(args[0]);
    if (command === 'pause' && Number.isInteger(args[0]) && args[0] >= 0 && args[0] <= 2000) return delay(args[0]);
    if (session.gate && session.gate !== 'form unavailable') throw Error('Page is gated');
    if (executing && command === 'done') {
      const result = await verifyCompletion(session, args[0] ?? {}, await engine.audit(session), browser);
      receipts.push({ op: 'done', verified: result.status === 'done', ...result,
        ...(result.status === 'unknown' && { error: result.reason }) });
      return result;
    }
    if (command === 'act') {
      const proof = await act(args[0], true, step);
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
      const locate = () => browser.locatorOperation(args[0], args[1], args[2], { ...locatorContext, step });
      const result = await locate().catch(async error => {
        if (!executing || !error.retryLocator) throw error;
        await browser.settle();
        await refresh();
        return locate();
      });
      const landing = result?.landing ?? benchmarkLanding(previous);
      if (landing) {
        await landed(landing);
        receipts.push({ op: 'follow', url: landing.url, status: landing.status });
        return landing.url;
      }
      if (locatorEdits.has(args[1])) {
        const proof = { op: args[1], verified: result?.verified !== false, ...actionNeed(result) };
        receipts.push(proof);
        if (!proof.verified) throw Object.assign(Error(proof.need ?? proof.error ?? 'Hopper could not verify the action.'),
          { saw: proof.onPage ?? proof });
        if (executing) await browser.settle();
        await refresh();
      }
      return result;
    }
    if (executing && command === 'assertLocator') {
      const [spec, matcher, negated, values] = args;
      if (!Object.hasOwn(locatorAssertions, matcher) || !Array.isArray(values)) throw Error('Unsupported locator assertion');
      const expected = {
        toBeVisible: true, toBeHidden: false, toBeChecked: values[0]?.checked ?? true,
      }[matcher] ?? values[matcher === 'toHaveAttribute' ? 1 : 0];
      await browser.settle();
      await refresh();
      const budget = Math.min(1500, Number(values.at(-1)?.timeout) || 800);
      const deadline = performance.now() + budget;
      let saw;
      let problem;
      do {
        try {
          const captureVisible = (matcher === 'toBeVisible' && !negated) || (matcher === 'toBeHidden' && negated);
          saw = await browser.locatorOperation(spec, locatorAssertions[matcher], values[0],
            { ...locatorContext, step, captureVisible });
          const passed = matcher === 'toContainText' ? clean(saw).includes(clean(expected)) :
            matcher === 'toHaveText' ? clean(saw) === clean(expected) : saw === expected;
          if (passed !== negated && expected !== undefined) return { verified: true, saw };
        } catch (error) {
          if (!error.retryLocator) throw error;
          problem = error;
        }
        if (performance.now() >= deadline) break;
        await browser.settle(Math.max(34, deadline - performance.now()));
        await refresh();
      } while (performance.now() < deadline);
      if (problem && saw === undefined) throw problem;
      throw Object.assign(Error('Locator assertion ' + matcher + ' failed.'),
        { saw, expected: negated ? { not: expected } : expected });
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
      program = await executeProgram({ code: input.code, browser, current, refresh, controls: () => session.controls,
        scriptCall: programCall, inputs: input.inputs, savedTargets: input.savedTargets, prepareTargets,
        literalInputs: input.literalInputs, savedPageInputs: input.savedPageInputs, patch: input.repair, repairAsk: input.repairAsk,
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
    if (result.error) receipts.push({ op: verb, verified: false, error: verb === 'code' ? codeError(result.error) : result.error });
    await refresh();
  }
  const after = current();
  const safety = await engine.audit(session);
  const blocked = audit => audit.blocked ?? audit.requests.reduce((counts, { method, outcome }) => {
    if (outcome === 'blocked') counts[method] = (counts[method] ?? 0) + 1;
    return counts;
  }, Object.create(null));
  const priorBlocks = blocked(auditBefore);
  const guard = { safetyVerified: safety.verified, writesReleased: safety.writesReleased - auditBefore.writesReleased,
    blockedClicks: safety.blockedClicks - auditBefore.blockedClicks,
    blockedFormSubmits: safety.blockedFormSubmits - auditBefore.blockedFormSubmits,
    blockedRequests: Object.fromEntries(Object.entries(blocked(safety)).filter(([key, count]) => count > (priorBlocks[key] ?? 0))
      .map(([key, count]) => [key, count - (priorBlocks[key] ?? 0)])) };
  const visits = browser.visits();
  const failed = !safety.verified || guard.blockedFormSubmits > 0 || guard.blockedClicks > 0 || needs.length > 0 ||
    (executing && (guardStop || guard.writesReleased > 0)) ||
    receipts.some(r => r.verified === false);
  const result = { receipts, needs, guard, diff: mcpDiff(before, after),
    view: executing ? failed ? current(true).text : '' : after.changed(before) || (failed ? after.text : ''),
    url: after.url, result: data, visits, failed,
    ...(executing && { statements: program.statements, failure: program.failed, assertions: program.assertions,
      requests, startUrl: before.url, targets: program.targets, rebindings: program.rebindings,
      pageInputs: program.pageInputs, repair: program.repair, repairRequested: program.repairRequested }),
    timing: start() };
  if (verb === 'act' || verb === 'code' || executing) {
    await trace({ phase: verb, view: { url: after.url, text: after.text }, actions: receipts,
      visited: visits.map(({ url, title }) => ({ url, title })), diff: result.diff, timing: result.timing,
      ...(executing && { statements: program.statements, requests, rebindings: program.rebindings, repair: program.repair }) });
  }
  return { ...result, safety };
}
