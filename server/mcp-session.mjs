import { mcpDiff, mcpView } from '../src/mcp-view.mjs';
import { actionOps } from '../src/mcp-ops.mjs';
import { search } from '../src/page-view.mjs';
import { accessibility, clean, parents } from '../src/observe.mjs';
import { actionCall, actionCandidates, labelError, locatorCall, refOf, snapshotCall, targetHint, targetName, targetProblem, unavailable } from '../src/mcp-targets.mjs';
import { clock, measured } from '../src/timing.mjs';
import { describeUrl, operation } from './engine.mjs';
import { declaredStep, plainStep } from './perform.mjs';
import { codeError, locatorAssertions, runBrowserCode } from './mcp-code.mjs';
import { executeProgram } from './mcp-execute.mjs';
import { verifyCompletion } from './mcp-finish.mjs';
import { choosePicker, customPicker } from './mcp-picker.mjs';
import { reorder } from './mcp-widgets.mjs';
import { attachedBrowser } from './mcp-attached.mjs';
import { locatorEdits, locatorPattern } from './mcp-locator.mjs';
import { inspectElements } from './mcp-read.mjs';
import { validPostingFile } from './posting-files.mjs';
import { badRequest } from './errors.mjs';
import { setTimeout as delay } from 'node:timers/promises';

const typed = new Set(['fill', 'choose', 'check', 'upload', 'date']);
function waitUrlMatcher(value, base) {
  if (typeof value !== 'string') {
    const pattern = locatorPattern(value);
    return url => pattern.test(url);
  }
  if (!value || value.length > 2048) throw Error('Supply a URL, path, or URL glob.');
  if (value.includes('*')) {
    if (value.length > 350) throw Error('Supply a URL glob of up to 350 characters.');
    const tokens = value.match(/\*\*|\*|./gs);
    return url => {
      if (url.length > 8192) return false;
      let prefixes = new Uint8Array(url.length + 1);
      prefixes[0] = 1;
      for (const token of tokens) {
        const wildcard = token === '*' || token === '**';
        const next = new Uint8Array(url.length + 1);
        if (wildcard) next[0] = prefixes[0];
        for (let index = 1; index <= url.length; index++) {
          const character = url[index - 1];
          next[index] = wildcard ? prefixes[index] || (token === '**' || character !== '/') && next[index - 1] :
            prefixes[index - 1] && character === token;
        }
        prefixes = next;
      }
      return prefixes[url.length] === 1;
    };
  }
  const expected = new URL(value, base).href;
  return url => url === expected;
}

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

  function pageGate(program) {
    if (session.gate && session.gate !== 'form unavailable') {
      throw targetProblem('Page is gated: ' + session.gate + '. Resolve the gate in the browser, then take a new snapshot.',
        [], snapshotCall(program, session.runId));
    }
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

  function explainCover(backend, label, action, program, node) {
    const view = current();
    const covering = session.observed.nodes.find(node => node.backend === backend);
    const explicit = covering && view.entries.get(refOf(covering));
    const ancestors = covering && [...parents(covering)];
    const dialog = ancestors?.find(node => node.attrs.role === 'dialog' || node.tag === 'dialog' || node.attrs['aria-modal'] === 'true');
    const controls = [...view.entries].filter(([, entry]) => ['button', 'control'].includes(entry.kind));
    const close = controls.find(([, entry]) => !entry.guarded && /^(?:close|dismiss|cancel|hide)(?:\b|$)/i.test(clean(entry.label ?? entry.text)) &&
      [...parents(entry.node)].some(parent => parent === (dialog ?? covering)));
    const name = explicit ? targetHint(refOf(covering), explicit) : [covering && refOf(covering), label].filter(Boolean).join(' ');
    const ref = node && refOf(node);
    const entry = ref && view.entries.get(ref);
    const candidates = actionCandidates(entry ? [[ref, entry]] : [], action, program, session.runId);
    const [dismissal] = actionCandidates(close ? [close] : [], { op: 'click' }, program, session.runId);
    if (dismissal) candidates.unshift(dismissal);
    const next = dismissal?.call ?? (dialog || !ref ? snapshotCall(program, session.runId) :
      actionCall({ op: 'scroll' }, ref, program, session.runId));
    const remedy = dismissal ? 'Click ' + dismissal.hint + ' before retrying.' : dialog ?
      'Find the dialog dismissal control before retrying.' : 'Move the target clear of the overlay before retrying.';
    return targetProblem('Covered by ' + name + '. ' + remedy, candidates, next);
  }

  async function act(action, scripted = false, step) {
    if (!action || typeof action !== 'object' || !actionOps.includes(action.op) || (scripted && !executing && action.op === 'upload')) {
      throw Error('Use a supported operation: ' + actionOps.join(', ') + '.');
    }
    pageGate(scripted);
    const view = current();
    const query = Object.fromEntries(['id', 'ref', 'label'].filter(key => action[key] !== undefined).map(key => [key, action[key]]));
    const choices = [...view.entries].filter(([, entry]) => ['control', 'button', 'link'].includes(entry.kind));
    if (Object.keys(query).length > 1 || query.label !== undefined &&
        (typeof query.label !== 'string' || !query.label.trim() || query.label.length > 200)) {
      const matching = choices.filter(([ref, entry]) => ref === query.ref || entry.node.mcpId === query.id && query.id !== undefined ||
        query.label && targetName(entry.label ?? entry.text) === targetName(query.label));
      const candidates = actionCandidates(matching.length ? matching : choices, action, scripted, session.runId);
      throw targetProblem('Supply a single visible label, ref, or explicit legacy id.', candidates, snapshotCall(scripted, session.runId));
    }
    if (typeof query.ref === 'string' && /^\d+$/.test(query.ref)) {
      const matching = choices.filter(([ref, entry]) => ref === 'n' + query.ref || entry.node.mcpId === Number(query.ref));
      const candidates = actionCandidates(matching, action, scripted, session.runId);
      throw targetProblem('A ref starts with n. A bare number can refer to a different field.', candidates, snapshotCall(scripted, session.runId));
    }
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
    const { id } = action;
    let { ref } = action;
    if (label !== undefined) {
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
      if (named.length !== 1) throw labelError(view, named, label, action, scripted, session.runId);
      ref = named[0][0];
    }
    const control = session.controls.find(c => c.visible && (id === c.id || ref === refOf(c.node)));
    const node = ref === undefined ? control?.node : view.nodes.get(ref);
    if ((ref !== undefined || id !== undefined) && !node) throw unavailable(view, session.mcpTargets, ref, id,
      { action, program: scripted, sessionId: session.runId });
    if (singular && !rebound) await step?.observe(view, node, query);
    const cover = (backend, label) => explainCover(backend, label, action, scripted, node);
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
      return { ...await reorder({ action, node, browser, refresh, current, explainCover: cover }), ...reResolved };
    }
    if (!attached && op === 'choose' && control && !control.commit && customPicker(control, session.entry.family)) {
      const proof = await choosePicker({ browser, field: control, value, controls: () => session.controls,
        observed: () => session.observed, refresh, explainCover: cover });
      return actionNeed({ ...proof, ...reResolved }, control.label);
    }
    if (typed.has(op) || op === 'type' && control && ['text', 'textarea', 'textbox'].includes(control.kind)) {
      const editable = field => field?.visible && !field.commit && ['text', 'textarea', 'textbox', 'dropdown', 'choice', 'toggle', 'file'].includes(field.kind);
      const resolved = ['fill', 'type'].includes(op) && control && operation(control) === 'date' ? 'date' : op === 'type' ? 'fill' : op;
      if (!editable(control) || control.node !== node || operation(control) !== resolved) {
        const controls = session.controls.filter(field => editable(field) && operation(field) === resolved);
        const matches = controls.map(field => [refOf(field.node), view.entries.get(refOf(field.node))]).filter(([, entry]) => entry);
        const candidates = actionCandidates(matches, action, scripted, session.runId);
        const replacement = editable(control) ? ' ' + refOf(control.node) + ' accepts ' + operation(control) + '.' : '';
        throw targetProblem('Use the ref of a visible editable field with ' + op + '.' + replacement, candidates, snapshotCall(scripted, session.runId));
      }
      const uploadKey = key ?? (String(value).endsWith('.pdf') ? 'resume' : 'photo');
      if (op === 'type' && typeof value !== 'string') throw Error('Provide text to type');
      const asked = op === 'type' ? String(control.value ?? '') + value : value;
      const { receipts: [receipt] } = await engine.act(session, [{ op: resolved, id: control.id, value: asked,
        ...(resolved === 'upload' && { key: uploadKey }) }], undefined, { interactive: true });
      const { diff, timing, ...proof } = receipt;
      if (proof.error) return { ...proof, ...reResolved, verified: false };
      if (!attached && op === 'upload' && proof.file?.inputRetained &&
          proof.file.files?.length === 1 && proof.file.files[0].name === asked) {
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
    const { landing = benchmarkLanding(previous), ...proof } = await browser.primitive(action, node, cover);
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
    unavailable: (ref, method, arg) => {
      if (typeof ref === 'string' && /^\d+$/.test(ref)) {
        const canonical = 'n' + ref;
        const entry = current().entries.get(canonical);
        const candidates = entry ? [{ ref: canonical, id: entry.node.mcpId,
          hint: targetHint(canonical, entry), call: locatorCall(canonical, method, arg) }] : [];
        return targetProblem('A ref starts with n. Copy a ref from the snapshot.', candidates, snapshotCall(true));
      }
      return unavailable(current(), session.mcpTargets, ref, undefined, { method, arg });
    },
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
    if (command === 'document') {
      const root = session.observed.nodes.find(node => node.frameSlot === '0:0' && node.tag === 'html');
      return { title: await browser.title(), elements: inspectElements(root ? [root] : []) };
    }
    if (command === 'waitForURL') {
      const matches = waitUrlMatcher(args[0], browser.url());
      const budget = Math.min(4500, Math.max(1, Number(args[1]?.timeout) || 800));
      const deadline = performance.now() + budget;
      while (!matches(browser.url()) && performance.now() < deadline) {
        if (browser.settle) await browser.settle(Math.min(400, deadline - performance.now()));
        await delay(24);
      }
      if (!matches(browser.url())) throw Object.assign(Error('The expected URL did not open. Read page.url() and check the navigation result.'),
        { saw: browser.url(), expected: args[0] });
      return true;
    }
    if (command === 'pause' && Number.isInteger(args[0]) && args[0] >= 0 && args[0] <= 2000) return delay(args[0]);
    pageGate(true);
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
      if (proof.verified === false || proof.error) throw Object.assign(Error(proof.need ?? proof.error ?? 'Hopper could not verify the action.'),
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
        const proof = { op: args[1], ...actionNeed(result), verified: result?.verified !== false && !result?.error };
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
      let saw;
      const result = await measured(() => act(action).catch(error => {
        saw = error.saw;
        throw error;
      }));
      const observed = await measured(refresh);
      receipts.push({ op: action?.op, ref: action?.ref, id: action?.id,
        ...result.value, ...(saw && { saw }), verified: !result.error && !observed.error && !result.value?.error && result.value?.verified !== false,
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
