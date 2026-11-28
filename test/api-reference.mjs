import { readFile, writeFile } from 'node:fs/promises';

const declarations = await readFile(new URL('../sdk/index.d.ts', import.meta.url), 'utf8');
const doc = new URL('../docs/api.md', import.meta.url);

function declaration(header) {
  const start = declarations.indexOf(header + ' {\n');
  if (start === -1) throw Error('Missing type: ' + header);
  return declarations.slice(start + header.length + 3).split('\n}')[0].trim().split('\n').map(line => line.trim());
}

const methods = [];
for (const line of declaration('export interface Hopper')) {
  if (/^\w+(?:<[^>]+>)?\(/.test(line)) methods.push(line);
  else methods[methods.length - 1] += ' ' + line;
}
const envelope = declaration('export interface Result<Data, Proof, Need = never>');
const code = value => '`' + value.replaceAll('|', '\\|') + '`';
const rows = methods.map(line => {
  const [, name, parameters, result] = /^(\w+)(?:<[^>]+>)?\((.+)\): Promise<(.+)>;$/.exec(line);
  const path = name === 'close' ? 'DELETE /v1/sessions/:id' : name === 'interact' ? 'POST /v2/:verb' : 'POST /v2/' + name;
  return '| ' + [path, name + '(' + parameters + ')', result].map(code).join(' | ') + ' |';
});
const fields = envelope.map(line => {
  const [field, type] = line.slice(0, -1).split(': ');
  return '| ' + [field, type].map(code).join(' | ') + ' |';
});
const start = '<!-- api-types:start -->';
const end = '<!-- api-types:end -->';
const generated = [
  start,
  '<!-- Generated from sdk/index.d.ts. Run npm run docs:api after editing the declarations. -->',
  '| HTTP | JavaScript and TypeScript | Result |',
  '| --- | --- | --- |',
  ...rows,
  '',
  '| Envelope field | Type |',
  '| --- | --- |',
  ...fields,
  end,
].join('\n');

const before = await readFile(doc, 'utf8');
if (!before.includes(start) || !before.includes(end)) throw Error('Missing API reference markers.');
const updated = before.slice(0, before.indexOf(start)) + generated + before.slice(before.indexOf(end) + end.length);
if (process.argv.includes('--check')) {
  if (updated !== before) throw Error('Refresh docs/api.md with npm run docs:api.');
} else {
  await writeFile(doc, updated);
}
