import { parse } from 'acorn';

const containers = new Set(['Program', 'BlockStatement', 'SwitchCase']);
const statement = node => /(?:Statement|Declaration)$/.test(node.type) &&
  !['BlockStatement', 'EmptyStatement', 'DebuggerStatement', 'FunctionDeclaration'].includes(node.type);

// Insert markers in the original program. The VM retains JavaScript control
// flow and lexical scopes, while the host owns the receipt and browser calls.
export function compileProgram(code) {
  const prefix = 'async function program() {\n"use strict";\n';
  const wrapped = prefix + code + '\n}';
  let tree;
  try {
    tree = parse(wrapped, { ecmaVersion: 'latest', locations: true });
  } catch (error) {
    if (!error.loc) throw error;
    const line = Math.min(code.split('\n').length, Math.max(1, error.loc.line - 2));
    throw Object.assign(Error('Invalid JavaScript: ' + error.message.replace(/ \(\d+:\d+\)$/, '')), {
      line, column: error.loc.column + 1, statement: code.split('\n')[line - 1]?.trim(),
    });
  }

  if (tree.body.length !== 1 || tree.body[0].end !== wrapped.length) throw Error('Provide a program body');
  const statements = [];
  const edits = [];
  let mark = '__hopperStatement';
  while (code.includes(mark)) mark += '_';
  const insert = (index, value) => edits.push({ index: index - prefix.length, value });

  function walk(node, parent, key) {
    if (typeof node?.type !== 'string') return;
    const header = ['ForStatement', 'ForInStatement', 'ForOfStatement'].includes(parent.type) &&
      ['init', 'left'].includes(key);
    if (statement(node) && !header && parent.type !== 'LabeledStatement' && !node.directive) {
      const id = statements.length;
      const codeEnd = node.body?.start ?? node.consequent?.start ?? node.end;
      statements.push({ line: node.loc.start.line - 2, column: node.loc.start.column + 1,
        statement: wrapped.slice(node.start, Math.max(node.start + 1, codeEnd)).trim().slice(0, 400) });
      const block = !containers.has(parent.type);
      insert(node.start, (block ? '{' : '') + mark + '(' + id + ');');
      if (block) insert(node.end, '\n}');
    }
    for (const [name, children] of Object.entries(node)) {
      if (Array.isArray(children)) for (const child of children) walk(child, node, name);
      else walk(children, node, name);
    }
  }
  const body = tree.body[0].body;
  for (const node of body.body.slice(1)) walk(node, body);
  let output = '';
  let start = 0;
  for (const { index, value } of edits.toSorted((a, b) => a.index - b.index)) {
    output += code.slice(start, index) + value;
    start = index;
  }
  return { code: output + code.slice(start), statements, mark };
}

const valueMethods = new Set(['fill', 'choose', 'check', 'date', 'upload', 'type', 'insertText', 'fillRichText', 'selectOption', 'setInputFiles']);
const objectValue = (node, names) => node?.type === 'ObjectExpression' ?
  node.properties.filter(property => property.type === 'Property' && !property.computed &&
    names.includes(property.key.name ?? property.key.value)).map(property => property.value) : [];

function mutationValues({ callee, arguments: args }) {
  if (callee.type === 'Identifier') {
    return ['fill', 'choose', 'check', 'date', 'upload'].includes(callee.name) ? [args[1]] : [];
  }
  if (callee.type !== 'MemberExpression' || callee.computed) return [];
  const name = callee.property.name;
  if (name === 'act' && callee.object.name === 'page') return objectValue(args[0], ['value', 'suffix']);
  if (!valueMethods.has(name)) return [];
  const offset = callee.object.name === 'page' ? 1 : 0;
  const value = args[offset];
  if (name === 'selectOption' && value?.type === 'ObjectExpression') return objectValue(value, ['label', 'value']);
  return name === 'fillRichText' ? args.slice(0, 2) : [value];
}

// Give literal browser values overridable defaults alongside named inputs.
export function bindLiteralInputs(code, inputs = {}) {
  if (typeof code !== 'string') return { code, inputs };
  const prefix = 'async function program() {\n';
  let tree;
  try { tree = parse(prefix + code + '\n}', { ecmaVersion: 'latest' }); }
  catch { return { code, inputs }; }
  const defaults = { ...inputs };
  const reserved = new Set(Object.keys(defaults));
  const names = new Map();
  const uses = new Map();
  const replacements = new Map();
  const mutations = [];
  const expectations = [];
  const returnedValues = [];
  let unsafeInputReference = false;
  function bind(node, existing = false) {
    if (node?.type !== 'Literal' || !['string', 'number', 'boolean'].includes(typeof node.value)) return;
    let name = names.get(node.value);
    if (!name && existing) return;
    if (!name) {
      let index = names.size + 1;
      do { name = 'value' + index++; } while (reserved.has(name));
      reserved.add(name);
      names.set(node.value, name);
      defaults[name] = node.value;
    }
    if (!existing) uses.set(name, (uses.get(name) ?? 0) + 1);
    replacements.set(node.start, { end: node.end, value: 'input(' + JSON.stringify(name) + ')' });
  }
  function collectReturn(node) {
    if (node?.type === 'ObjectExpression') {
      for (const property of node.properties) {
        if (property.type === 'Property' && property.kind === 'init') collectReturn(property.value);
      }
    } else if (node?.type === 'ArrayExpression') {
      for (const element of node.elements) collectReturn(element);
    } else if (node?.type === 'Literal') {
      returnedValues.push(node);
    }
  }
  function walk(node, parent, inProgram) {
    if (typeof node?.type !== 'string') return;
    if (inProgram && node.type === 'ReturnStatement') collectReturn(node.argument);
    if (node.type === 'Identifier' && node.name === 'input') {
      const arg = parent?.type === 'CallExpression' && parent.callee === node && parent.arguments[0];
      if (arg?.type === 'Literal' && typeof arg.value === 'string') reserved.add(arg.value);
      else unsafeInputReference = true;
    }
    if (node.type === 'CallExpression') {
      mutations.push(...mutationValues(node));
      if (node.callee.name === 'expect') expectations.push(node.arguments[1]);
      if (node.callee.type === 'MemberExpression' && ['toHaveValue', 'toHaveText', 'toContainText'].includes(node.callee.property.name)) {
        expectations.push(node.arguments[0]);
      }
    }
    const inBody = inProgram && !['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(node.type);
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(child => walk(child, node, inBody));
      else walk(value, node, inBody);
    }
  }
  const program = tree.body[0];
  walk(program.body, program, true);
  if (unsafeInputReference) return { code, inputs };
  // A literal shared with a named default does not uniquely identify an input.
  const namedValues = new Set(Object.values(inputs));
  for (const value of mutations) bind(value);
  for (const value of expectations) if (!namedValues.has(value?.value)) bind(value, true);
  if (!replacements.size) return { code, inputs };
  function applyReplacements() {
    let updated = code;
    for (const [start, { end, value }] of [...replacements].sort(([a], [b]) => b - a)) {
      updated = updated.slice(0, start - prefix.length) + value + updated.slice(end - prefix.length);
    }
    return updated;
  }
  const updated = applyReplacements();
  if (updated.length > 12000 || JSON.stringify(defaults).length > 12000) return { code, inputs };
  const literalInputs = [...uses].filter(([name, count]) => count === 1 && !namedValues.has(defaults[name])).map(([name]) => name);
  return { code: updated, inputs: defaults, literalInputs, codeWithPageInputs(pageInputs) {
    if (!Object.keys(pageInputs).length) return updated;
    for (const node of returnedValues) {
      if (Object.hasOwn(pageInputs, names.get(node.value))) bind(node, true);
    }
    const stored = applyReplacements();
    return stored.length <= 12000 ? stored : updated;
  } };
}
