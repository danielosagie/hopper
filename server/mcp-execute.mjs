import { isDeepStrictEqual } from 'node:util';
import { clock, measured } from '../src/timing.mjs';
import { clean } from '../src/observe.mjs';
import { runBrowserCode } from './mcp-code.mjs';

const edits = new Set(['fill', 'choose', 'check', 'date', 'upload']);
const reads = new Set(['see', 'find', 'read', 'options', 'box', 'canvasPixels', 'settle']);
const text = value => clean(value).toLowerCase().replace(/[\s:*]+$/, '');

function roleOf(entry) {
  const { node, kind, controlKind } = entry;
  if (node.attrs.role) return node.attrs.role;
  if (kind === 'control') {
    if (controlKind === 'dropdown') return 'combobox';
    if (controlKind === 'choice') return node.attrs.type === 'radio' ? 'radio' : 'listbox';
    if (controlKind === 'toggle') return 'checkbox';
    if (['text', 'textarea', 'password'].includes(controlKind)) return 'textbox';
    return controlKind;
  }
  return kind === 'button' ? node.tag : kind;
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
  const fields = new Map(controls.map(field => ['n' + field.node.backend, field]));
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
    throw Object.assign(Error('Select a unique visible label'), { saw: matches });
  }
  const found = ref ?? (field ? 'n' + field.node.backend : matches[0]?.ref);
  const node = view.nodes.get(found);
  if (!node) throw Object.assign(Error('Target is unavailable. Refresh the page view.'), { saw: null });
  return { node, ref: found, field: field ?? controls.find(row => row.visible && row.node === node) };
}

export async function executeProgram({ code, browser, current, refresh, controls, scriptCall, audit }) {
  const statements = [];
  let assertions = 0;
  async function operate(name, args) {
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
      return scriptCall('act', { op: name, ...targetOf(args[0]), value, ...(name === 'upload' && { key: args[2] }) });
    }
    if (name === 'goTo') return scriptCall('act', { op: 'goto', url: args[0] });
    if (name === 'see') return { text: current(args[0] === 'full').text, url: browser.url() };
    if (name === 'find') return rows(current(), controls(), args[0]);
    if (reads.has(name)) {
      const view = current();
      const { node, ref, field } = resolve(view, controls(), args[0], name);
      if (name === 'box') return browser.elementBox(node);
      if (name === 'canvasPixels') return browser.canvasPixels(node, args[1]);
      if (name === 'options') return field?.options?.length ? field.options : node.deepOptions ?? [];
      return { ...view.read(ref),
        ...(field && !['password', 'file'].includes(field.kind) && { value: await browser.readField(node) }),
        ...(field?.options && { options: field.options }) };
    }
    return scriptCall(name, ...args);
  }

  async function dispatch(statement, name, ...args) {
    const stop = clock();
    const action = name === 'act' ? args[0]?.op : name === 'locator' ? args[1] : name;
    const operation = { op: action, ...(statement && { run: statement.run }) };
    statement?.row.operations.push(operation);
    try {
      const result = await operate(name, args);
      if (edits.has(name) || ['act', 'goTo'].includes(name) ||
          name === 'locator' && ['click', 'hover', 'fill', 'selectOption', 'check', 'uncheck'].includes(action)) await audit();
      Object.assign(operation, { status: 'returned', ...(result?.verified === true && { verified: true }) });
      return result;
    } catch (error) {
      Object.assign(operation, { status: 'failed', error: String(error.message ?? error).split('\n', 1)[0].slice(0, 300),
        expected: Object.hasOwn(error, 'expected') ? error.expected :
          name === 'expect' ? args[1] : { operation: action, arguments: args },
        saw: error.saw ?? null });
      throw error;
    } finally {
      operation.timing = stop();
    }
  }

  let failed;
  let result;
  const execution = { statements, dispatch };
  try {
    result = await runBrowserCode(code, undefined, () => ({ url: browser.url(), viewport: browser.viewport() }), execution);
  } catch (error) {
    const last = execution.last;
    const { line, column, statement } = error.line === undefined ? last?.row ?? {} : error;
    const failedOperation = last?.row.operations.findLast(operation => operation.run === last.run && operation.status === 'failed');
    failed = { line, column, statement, ...failedOperation,
      error: failedOperation?.error ?? String(error.message ?? error).split('\n', 1)[0].slice(0, 300),
      expected: failedOperation ? failedOperation.expected : 'statement completes', saw: failedOperation?.saw ?? null };
  }
  // A failed proof or a write fence stop still holds if a program catches the exception.
  return { result, statements, failed, assertions };
}
