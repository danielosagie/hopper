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
