import { isDeepStrictEqual } from 'node:util';
import { clock } from '../src/timing.mjs';
import { clean, parents, textOf } from '../src/observe.mjs';
import { codeError, runBrowserCode } from './mcp-code.mjs';
import { locatorEdits } from './mcp-locator.mjs';
import { labelError, refOf, roleOf, unavailable } from '../src/mcp-targets.mjs';
import { describePageValueSource, describeTarget, replayTarget } from './program-targets.mjs';

const edits = new Set(['fill', 'choose', 'check', 'date', 'upload']);
const reads = new Set(['see', 'find', 'read', 'options', 'box', 'canvasPixels', 'settle']);
const text = value => clean(value).toLowerCase().replace(/[\s:*]+$/, '');

function visiblePageValues(view, includeAllVisible = false) {
  const values = [];
  const visibleRefs = includeAllVisible ? view.entries : new Set(view.text.split('\n').map(line => line.split(' ', 1)[0]));
  for (const [ref, node] of view.nodes) {
    if (node.tag !== 'dt' || !visibleRefs.has(ref)) continue;
    const list = [...parents(node.parent)].find(parent => parent.tag === 'dl');
    if (!list) continue;
    const source = describePageValueSource(list);
    const labels = { label: text(textOf(node)), frame: node.frameSlot ?? '0:0', source };
    const following = node.parent.children.filter(item => item.type === 1 && item.index > node.index);
    for (const definition of following) {
      if (definition.tag !== 'dd') break;
      if (definition.visible && visibleRefs.has(refOf(definition))) values.push({ ...labels, value: textOf(definition) });
    }
  }
  return values;
}

function matchesPageValueSource(saved, candidate) {
  if (saved.id) return saved.id === candidate.id;
  if (saved.section) return saved.section === candidate.section;
  return saved.path === candidate.path;
}

function mutationValue(name, args) {
  if (name === 'fill' || name === 'choose') return args[1];
  if (name === 'act' && ['fill', 'choose'].includes(args[0]?.op)) return args[0].value;
  if (name === 'locator' && ['fill', 'selectOption'].includes(args[1])) {
    return typeof args[2] === 'string' ? args[2] : args[2]?.label;
  }
}

function targetOf(target) {
  if (Number.isSafeInteger(target) && target > 0) return { id: target };
  if (typeof target === 'string' && target.trim() && target.length <= 200) {
    return /^n\d+$/.test(target) ? { ref: target } : { label: target };
  }
  if (target && typeof target === 'object' && typeof target.ref === 'string' && /^n\d+$/.test(target.ref)) {
    return { ref: target.ref };
  }
  throw Error('Provide a control ID, visible ref, or exact label');
}

function rows(view, controls, query = {}) {
  if (typeof query === 'string') query = { text: query };
  if (!query || !['text', 'role'].every(key => query[key] === undefined ||
      typeof query[key] === 'string' && query[key].length <= 200)) throw Error('Provide text or a role to find');
  const fields = new Map(controls.map(field => [refOf(field.node), field]));
  const wanted = text(query.text);
  const matches = [];
  for (const [ref, entry] of view.entries) {
    const field = fields.get(ref);
    const role = roleOf(entry);
    const label = entry.label ?? entry.text;
    if (query.role !== undefined && role !== query.role ||
        wanted && !(query.exact ? text(label) === wanted : text(label).includes(wanted))) continue;
    matches.push({ ref, role, label: label.slice(0, 250),
      ...(field && { id: field.id, kind: field.kind }),
      ...(entry.href && { href: entry.href }),
      ...(entry.guarded || field?.commit ? { guarded: true } : {}),
      ...(entry.covered && { covered: true }) });
    if (matches.length === 48) break;
  }
  return matches;
}

function resolve(view, controls, target, operation) {
  const { id, label, ref } = targetOf(target);
  const field = id === undefined ? undefined : controls.find(row => row.id === id && row.visible);
  let matches = label === undefined ? [] : rows(view, controls, { text: label, exact: true });
  if (matches.length > 1 && ['read', 'options'].includes(operation)) {
    const fields = matches.filter(row => row.id !== undefined);
    if (fields.length === 1) matches = fields;
  }
  if (label !== undefined && matches.length !== 1) {
    throw labelError(view, matches.map(row => [row.ref, view.entries.get(row.ref)]), label);
  }
  const found = ref ?? (field ? refOf(field.node) : matches[0]?.ref);
  const node = view.nodes.get(found);
  if (!node) throw unavailable(view, undefined, found, id);
  return { node, ref: found, field: field ?? controls.find(row => row.visible && row.node === node) };
}

export async function executeProgram({ code, browser, current, refresh, controls, scriptCall, audit, inputs,
  literalInputs, savedPageInputs, savedTargets, prepareTargets, patch, repairAsk }) {
  const statements = [];
  let assertions = 0;
  const targets = Object.create(null);
  const rebindings = [];
  let repair;
  let stopped;
  let repairRequested = false;
  const literals = new Map((literalInputs ?? []).filter(name => typeof inputs[name] === 'string').map(name => [inputs[name], name]));
  const inferred = new Map();
  const pageInputs = Object.create(null);
  let lastPageRead;
  let lastOperation;

  const readsPageInput = (key, after = false) => Object.entries(savedPageInputs ?? {}).filter(([name, binding]) =>
    binding.read === key && Boolean(binding.after) === after && !Object.hasOwn(inputs, name));

  function loadPageInputs(values, bindings) {
    for (const [name, binding] of bindings) {
      const matches = values.filter(item => item.frame === binding.frame && item.label === binding.label &&
        matchesPageValueSource(binding.source, item.source));
      if (matches.length !== 1 || !matches[0].value) {
        throw Object.assign(Error('Saved page input "' + binding.label + '" has no unique visible value.'),
          { expected: binding, saw: matches, candidates: [] });
      }
      pageInputs[name] = matches[0].value;
    }
  }

  async function observeTarget(key, view, node, query, value) {
    if (!key || !node?.visible) return;
    await prepareTargets?.();
    const target = describeTarget(view, node);
    targets[key] = { query, target };
    const name = literals.get(value);
    if (!name) return;
    const label = text(target.label || target.name);
    const frame = target.frame;
    const bindingFrom = ({ key: read, values, before, view }) => {
      if (before && before === view) return null;
      values ??= visiblePageValues(view, true);
      const matches = values.filter(item => item.frame === frame && item.label === label);
      const [match] = matches;
      if (matches.length !== 1 || match.value !== value) return null;
      if (before && visiblePageValues(before, true).some(item => isDeepStrictEqual(item, match))) return null;
      return { read, label, frame, source: match.source, ...(before && { after: true }) };
    };
    const explicit = lastPageRead && bindingFrom(lastPageRead);
    const binding = explicit ?? (lastOperation && bindingFrom(lastOperation));
    if (!inferred.has(name) || !isDeepStrictEqual(inferred.get(name), binding)) {
      inferred.set(name, inferred.has(name) ? null : binding);
    }
  }

  async function resolveTarget(key, view, query, statement, frame, scope) {
    const saved = savedTargets?.[key];
    if (!saved || !isDeepStrictEqual(saved.query, query)) return;
    await prepareTargets?.();
    let match;
    try {
      match = replayTarget(view, saved.target, undefined, frame, await scope?.(view), query);
    } catch (error) {
      if (!error.candidates || repairRequested) throw Object.assign(error, { step: key });
      let replacement = patch?.step === key ? patch.target : undefined;
      if (repairAsk && error.candidates.length) {
        repairRequested = true;
        execution.extendDeadline?.(12_000);
        try {
          replacement = await repairAsk({ step: key, statement: statement?.row.statement,
            target: saved.target, candidates: error.candidates, view: current(true).text });
        } catch (reason) {
          error.message += '. Repair request failed: ' + String(reason.message ?? reason).slice(0, 150);
        }
      }
      if (!replacement) throw Object.assign(error, { step: key });
      repairRequested = true;
      if (repairAsk) {
        await refresh();
        await prepareTargets?.();
        view = current();
      }
      try { match = replayTarget(view, saved.target, replacement, frame, await scope?.(view), query); }
      catch (invalid) { throw Object.assign(invalid, { step: key }); }
      repair = { step: key, from: saved.target, to: match.target };
    }
    const { node, target } = match;
    targets[key] = { query, target: match.repaired ? target : saved.target };
    if (match.repaired || target.name !== saved.target.name || target.label !== saved.target.label ||
        saved.target.visibleText && target.visibleText !== saved.target.visibleText ||
        target.path !== saved.target.path) {
      rebindings.push({ step: key, from: saved.target, to: target,
        ref: refOf(node), ...(match.repaired && { repaired: true }) });
    }
    return node;
  }

  async function operate(name, args, step) {
    const call = (command, ...values) => scriptCall(command, ...values, step);

    if (name === 'expect') {
      const [saw, expected, label] = args;
      if (!isDeepStrictEqual(saw, expected)) throw Object.assign(Error(typeof label === 'string' ?
        label.slice(0, 200) : 'Program expectation failed'), { saw, expected });
      assertions++;
      return { verified: true };
    }
    if (name === 'settle' || name === 'load') {
      const proof = await browser.settle(args[0]);
      await refresh();
      if (!proof.settled) throw Object.assign(Error('Page did not settle'), { saw: proof, expected: 'quiet DOM, animations and requests' });
      return proof;
    }
    if (edits.has(name)) {
      const value = name === 'check' && args[1] === undefined ? true : args[1];
      return call('act', { op: name, ...targetOf(args[0]), value, ...(name === 'upload' && { key: args[2] }) });
    }
    if (name === 'goTo') return call('act', { op: 'goto', url: args[0] });
    if (name === 'see') {
      const view = current(args[0] === 'full');
      const bindings = readsPageInput(step.key);
      if (step.key && (bindings.length || literals.size)) {
        const values = visiblePageValues(view);
        if (literals.size) lastPageRead = { key: step.key, values };
        loadPageInputs(values, bindings);
      }
      return { text: view.text, url: browser.url() };
    }
    if (name === 'find') {
      const view = current();
      const query = args[0];
      const namedRole = query?.role && typeof query.text === 'string' && text(query.text);
      const rebound = (query?.exact || namedRole) && await step.resolve(view, query);
      if (rebound) {
        const entry = view.entries.get(refOf(rebound));
        if (entry) {
          const field = controls().find(item => item.node === rebound);
          return [{ ref: refOf(rebound), role: roleOf(entry), label: entry.label ?? entry.text,
            ...(field && { id: field.id, kind: field.kind }), ...(entry.href && { href: entry.href }),
            ...(entry.guarded || field?.commit ? { guarded: true } : {}), ...(entry.covered && { covered: true }) }];
        }
      }
      const matches = rows(view, controls(), query);
      if (matches.length === 1 && (query?.exact || namedRole && text(matches[0].label) === namedRole)) {
        await step.observe(view, view.nodes.get(matches[0].ref), query);
      }
      return matches;
    }
    if (reads.has(name)) {
      const view = current();
      const query = targetOf(args[0]);
      const rebound = await step.resolve(view, query);
      const { node, ref, field } = resolve(view, controls(), rebound ? { ref: refOf(rebound) } : args[0], name);
      if (!rebound) await step.observe(view, node, query);
      if (name === 'box') return browser.elementBox(node);
      if (name === 'canvasPixels') return browser.canvasPixels(node, args[1]);
      if (name === 'options') return field?.options?.length ? field.options : node.deepOptions ?? [];
      return { ...view.read(ref),
        ...(field && !['password', 'file'].includes(field.kind) && { value: await browser.readField(node) }),
        ...(field?.options && { options: field.options }) };
    }
    return call(name, ...args);
  }

  async function dispatch(statement, name, ...args) {
    if (stopped) throw stopped;
    const stop = clock();
    const action = name === 'act' ? args[0]?.op : ['locator', 'assertLocator'].includes(name) ? args[1] : name;
    const edit = edits.has(name) || ['act', 'goTo'].includes(name) || name === 'locator' && locatorEdits.has(action);
    const key = statement && [statement.id, statement.run,
      statement.row.operations.filter(operation => operation.run === statement.run).length].join('.');
    const targetKey = part => key && (part ? key + '.' + part : key);
    const operation = { op: action, ...(statement && { run: statement.run }) };
    // In a text visibility assertion, the text match is part of the proof.
    const textAssertion = name === 'assertLocator' && ['toBeVisible', 'toBeHidden'].includes(action) &&
      args[0].findLast(part => !['nth', 'filter'].includes(part.by))?.by === 'text';
    const step = {
      key,
      resolve: (view, query, part, frame, scope) => textAssertion ? undefined :
        resolveTarget(targetKey(part), view, query, statement, frame, scope),
      observe: (view, node, query, part) => observeTarget(targetKey(part), view, node, query, mutationValue(name, args)),
    };
    statement?.row.operations.push(operation);
    try {
      const before = key && literals.size && current();
      let result;
      try {
        result = await operate(name, args, step);
      } finally {
        if (edit) await audit();
      }
      if (key) {
        const bindings = readsPageInput(key, true);
        if (bindings.length) loadPageInputs(visiblePageValues(current(), true), bindings);
        if (before) lastOperation = { key, before, view: current() };
      }
      if (name === 'assertLocator' && result?.verified || name === 'done' && result?.status === 'done') assertions++;
      Object.assign(operation, { status: 'returned', ...(result?.verified === true && { verified: true }),
        ...(result?.reResolved && { reResolved: result.reResolved }),
        ...(name === 'done' && { verdict: result.status }) });
      return result;
    } catch (error) {
      lastOperation = undefined;
      Object.assign(operation, { status: 'failed', error: String(error.message ?? error).split('\n', 1)[0].slice(0, 300),
        expected: Object.hasOwn(error, 'expected') ? error.expected :
          name === 'expect' ? args[1] : { operation: action, arguments: args },
        saw: error.saw ?? null,
        ...(error.candidates && { step: error.step ?? key, candidates: error.candidates, target: error.savedTarget }) });
      if (error.candidates) {
        stopped = error;
        stopped.failure = { ...statement?.row, ...operation };
      }
      throw error;
    } finally {
      operation.timing = stop();
    }
  }

  let failed;
  let result;
  const execution = { statements, dispatch, inputs };
  try {
    result = await runBrowserCode(code, undefined, () => ({ url: browser.url(), viewport: browser.viewport(),
      ...(Object.keys(pageInputs).length > 0 && { pageInputs }) }), execution);
  } catch (error) {
    const last = execution.last;
    const { line, column, statement } = error.line === undefined ? last?.row ?? {} : error;
    const failedOperation = last?.row.operations.findLast(operation => operation.run === last.run && operation.status === 'failed');
    failed = { line, column, statement, ...failedOperation,
      error: failedOperation?.error ?? codeError(String(error.message ?? error).split('\n', 1)[0].slice(0, 300)),
      expected: failedOperation ? failedOperation.expected : 'statement completes', saw: failedOperation?.saw ?? null };
  }
  if (stopped) {
    const { line, column, statement, op, error, step, candidates, target, saw, expected } = stopped.failure;
    failed = { line, column, statement, op, error, step, candidates, target, saw, expected };
  }
  return { result, statements, failed, assertions, targets, rebindings, repair, repairRequested,
    pageInputs: Object.fromEntries([...inferred].filter(([, binding]) => binding)) };
}
