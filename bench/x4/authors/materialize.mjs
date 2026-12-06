import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { Script } from 'node:vm';
import { resolve } from 'node:path';

const source = new URL('../', import.meta.url);
const receipts = resolve(process.argv[2] ?? 'w3-shared/setup');
const hash = data => createHash('sha256').update(data).digest('hex');
const read = path => readFile(resolve(receipts, path), 'utf8');
const write = (path, object) => writeFile(new URL(path, source), JSON.stringify(object, null, 2) + '\n');
const lines = text => text.trim().split('\n').map(JSON.parse);

const authorStream = await read('author.jsonl');
const authorEvents = lines(authorStream);
const opening = authorEvents.find(event => event.type === 'system' && event.subtype === 'init');
const author = authorEvents.findLast(event => event.type === 'result');
const assistant = authorEvents.filter(event => event.type === 'assistant');
const model = 'claude-opus-5-5';
if (opening?.model !== model || opening.tools.length || opening.mcp_servers.length ||
    assistant.some(event => event.message.model !== model ||
      event.message.content.some(part => !['text', 'thinking'].includes(part.type))) ||
    !author?.modelUsage?.[model] || author.is_error) throw Error('Unexpected blind author transcript.');

const authored = JSON.parse(author.result);
await write('tasks.json', authored);
await write('author.json', {
  model, effort: 'low', projectPathMasked: true, tools: [],
  promptSha256: hash(await readFile(new URL('author-prompt.txt', source))),
  responseSha256: hash(author.result), streamSha256: hash(authorStream), usage: author.modelUsage[model],
});

if (process.argv.includes('--tasks-only')) process.exit(0);

const helperStream = await read('helper.jsonl');
const helperEvents = lines(helperStream);
const items = helperEvents.filter(event => event.type === 'item.completed').map(event => event.item);
const response = items.findLast(item => item.type === 'agent_message')?.text;
if (!response || items.some(item => !['agent_message', 'reasoning', 'plan'].includes(item.type)) ||
    !helperEvents.some(event => event.type === 'turn.completed')) throw Error('Unexpected helper author transcript.');
const helper = JSON.parse(response.replace(/^\s*```(?:json)?\s*|\s*```\s*$/gi, ''));
if (typeof helper.code !== 'string' || typeof helper.prompt !== 'string' || helper.code.split('\n').length > 200 ||
    !helper.code.includes('state.helpers')) throw Error('Invalid helper payload.');
const state = {};
await new Script('(async () => {' + helper.code + '\n})()').runInNewContext({ state }, { timeout: 3000 });
const exportedHelpers = Object.keys(state.helpers ?? {});
if (exportedHelpers.length < 2) throw Error('The helper failed to initialize.');
await write('playwriter-helper.json', helper);
await write('helper-author.json', {
  model: 'gpt-6.2-sol', tier: 'ultrafast', effort: 'high', projectPathMasked: true, tools: [],
  publicDocs: 'https://github.com/remorses/playwriter/blob/playwriter%400.13.0/playwriter/src/skill.md',
  publicDocsSha256: hash(await read('playwriter-public.md')),
  promptSha256: hash(await readFile(new URL('helper-prompt.txt', source))),
  responseSha256: hash(response), streamSha256: hash(helperStream), exportedHelpers,
  usage: helperEvents.findLast(event => event.type === 'turn.completed')?.usage,
});
