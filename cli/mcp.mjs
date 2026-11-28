import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { issue, publicError } from '../server/errors.mjs';
import { defaultDirectory } from '../server/config.mjs';
import { hopperEnv } from '../src/env.mjs';
import { connect, modelOptions, openService } from './runtime.mjs';

const string = { type: 'string' };
const object = { type: 'object' };
const source = { url: string, sessionId: string };
const intents = { type: 'array', minItems: 1, maxItems: 100, items: {
  type: 'object', required: ['op', 'id', 'value'], properties: {
    op: { enum: ['fill', 'choose', 'check', 'date', 'upload'] }, id: { type: 'integer', minimum: 1 },
    value: { type: ['string', 'number', 'boolean'] }, key: { enum: ['resume', 'photo'] },
  },
} };
const tool = (name, description, properties, required = []) => ({
  name: 'hopper_' + name, description, inputSchema: { type: 'object', properties, required, additionalProperties: false },
});
const tools = [
  tool('see', 'Read a page or refresh a session. Use the numbered field IDs with hopper_act. Set keepOpen to false for a one-off read.',
    { ...source, keepOpen: { type: 'boolean', default: true } }),
  tool('act', 'Apply typed field edits in a session from hopper_see. Returns a diff and browser read-back. Form submission requires separate human approval.',
    { sessionId: string, intents }, ['sessionId', 'intents']),
  tool('run', 'Follow a goal from a URL and stop at the submit boundary. Use sources and limit instead of url to start a background job-board run.',
    { url: string, goal: string, data: object, stopAt: { const: 'submit' }, schema: object,
      sources: { type: 'array', items: string }, limit: { type: 'integer', minimum: 1, maximum: 40 }, criteria: object }, ['goal']),
  tool('extract', 'Read structured values from a URL or session with JSON Schema and cite a page node for each value.',
    { ...source, schema: object }, ['schema']),
  tool('runs', 'List recent run links or check one run by ID. Set task to true for a background run.',
    { id: string, limit: { type: 'integer', minimum: 1, maximum: 20 }, task: { type: 'boolean' } }),
];
const versions = new Set(['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25']);

function clip(text, limit) {
  return text.length <= limit ? text : text.slice(0, limit) + '\n[More in the run trace]';
}

function render(verb, result) {
  const { ok, data, proof, needs, run, error } = result;
  const info = { ok, run, error: error ?? undefined };
  if (needs.length) {
    info.needs = needs.slice(0, 12).map(need => clip(typeof need === 'string' ? need : need.question ?? need.field ?? '', 160));
    if (needs.length > 12) info.totalNeeds = needs.length;
  }
  if (verb === 'see' && data) {
    return clip(data.text, 6400) + '\n' + JSON.stringify({ ...info, sessionId: data.sessionId, url: data.url });
  }
  if (verb === 'act' && data) {
    info.diff = clip(data.diff, 2400);
    info.proof = proof.slice(0, 12).map(row => ({ id: row.id, verified: row.verified ?? false, error: row.error }));
    if (proof.length > 12) info.totalActions = proof.length;
  }
  if (verb === 'extract' || verb === 'run') {
    info.data = verb === 'extract' ? data : data && { status: data.status, stop: data.stop?.label, step: data.stop?.step, values: data.values };
    const extracts = proof.filter(row => row.path !== undefined);
    if (extracts.length) info.sources = extracts.slice(0, 18).map(row => ({
      path: row.path, text: clip(row.text ?? '', 160), node: row.node?.backendNodeId,
    }));
    if (extracts.length > 18) info.totalSources = extracts.length;
    if (verb === 'run') {
      const fields = proof.filter(row => row.match !== undefined);
      info.proof = { matched: fields.filter(row => row.match).length, fields: fields.length,
        safetyVerified: proof.find(row => 'safetyVerified' in row)?.safetyVerified };
    }
  }
  const serialized = JSON.stringify(info);
  if (serialized.length <= 8000) return serialized;
  return JSON.stringify({ ok, run, error: info.error, summary: 'Open the run trace for the full result.' });
}

const content = (text, isError = false) => ({ content: [{ type: 'text', text }], ...(isError && { isError }) });
const requestError = (code, message) => Object.assign(Error(message), { rpcCode: code });

export async function mcp(flags) {
  let server;
  let client;
  let initialized = false;
  const base = hopperEnv('HOPPER_URL');
  const start = () => client ??= (async () => {
    if (base && !flags.offline) return connect(base);
    const directory = flags.offline ? join(await defaultDirectory(), 'offline') : undefined;
    server = await openService({ ...modelOptions(flags), directory, port: flags.port === undefined ? 0 : Number(flags.port) }, { offline: flags.offline });
    console.error('Hopper dashboard ' + server.url + ' (token file ' + server.tokenPath + ')');
    return connect(server.url, server.tokenPath);
  })();

  async function runs(args, advanced) {
    const { id, limit = 10, task = false } = args;
    if (!Number.isInteger(limit) || limit < 1 || limit > 20 || id !== undefined && typeof id !== 'string' || typeof task !== 'boolean') {
      return content(JSON.stringify(issue('invalid_request', 'Invalid run ID, task option or limit.', 'Use a string ID and a limit between 1 and 20.')), true);
    }
    const endpoint = server?.url ?? base;
    const summarize = row => ({ id: row.id, kind: row.kind, status: row.status,
      url: endpoint + (task ? '/#tasks/' : '/#runs/') + encodeURIComponent(row.id),
      ...(task && { progress: row.progress, questions: row.answersNeeded?.length, error: row.error &&
        issue(row.error.code ?? 'goal_incomplete', row.error.message) }) });
    if (id) return content(JSON.stringify(summarize(await (task ? advanced.tasks : advanced.runs).get(id))));
    const rows = task ? (await advanced.tasks.list()).tasks : (await advanced.runs.list({ limit })).runs;
    return content(JSON.stringify({ runs: rows.slice(0, limit).map(summarize) }));
  }

  async function call({ name, arguments: args = {} } = {}) {
    if (!tools.some(tool => tool.name === name)) throw requestError(-32602, 'Unknown Hopper tool.');
    if (!args || typeof args !== 'object' || Array.isArray(args)) throw requestError(-32602, 'Provide a tool arguments object.');
    try {
      const { api, advanced } = await start();
      const verb = name.slice(7);
      if (verb === 'runs') return runs(args, advanced).catch(toolError);
      const result = verb === 'see' ? await api.see(args) :
        verb === 'act' ? await api.act(args.sessionId, args.intents) :
        verb === 'run' ? await api.run(args.goal, args) : await api.extract(args, args.schema);
      return content(render(verb, result), !result.ok);
    } catch (error) { return toolError(error); }
  }

  async function dispatch({ method, params }) {
    if (method === 'initialize') {
      initialized = true;
      return { protocolVersion: versions.has(params?.protocolVersion) ? params.protocolVersion : '2025-11-25',
        capabilities: { tools: {} }, serverInfo: { name: 'hopper', version: '0.1.0' } };
    }
    if (method === 'ping') return {};
    if (!initialized) throw requestError(-32002, 'Initialize the MCP connection first.');
    if (method === 'tools/list') return { tools };
    if (method === 'tools/call') return call(params);
    throw requestError(-32601, 'MCP method was not found.');
  }

  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  const active = new Set();
  const send = (id, fields) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, ...fields }) + '\n');
  async function receive(line) {
    let request;
    try { request = JSON.parse(line); }
    catch { return send(null, { error: { code: -32700, message: 'Invalid JSON.', data: { fix: 'Send one JSON-RPC message per line.' } } }); }
    if (request?.jsonrpc !== '2.0' || typeof request.method !== 'string') {
      return send(request?.id ?? null, { error: { code: -32600, message: 'Invalid JSON-RPC request.',
        data: { fix: 'Include the JSON-RPC version and method name.' } } });
    }
    if (!Object.hasOwn(request, 'id')) return;
    try { send(request.id, { result: await dispatch(request) }); }
    catch (error) {
      send(request.id, { error: { code: error.rpcCode ?? -32603, message: error.rpcCode ? error.message : 'The MCP request failed.',
        data: { fix: 'Initialize the connection, call tools/list, and check the tool name and arguments.' } } });
    }
  }

  const stop = () => lines.close();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    for await (const line of lines) {
      if (!line.trim()) continue;
      const pending = receive(line);
      active.add(pending);
      pending.finally(() => active.delete(pending)).catch(() => {});
    }
    await Promise.allSettled(active);
  } finally {
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
    await server?.close();
  }
}

function toolError(error) {
  return content(JSON.stringify(error.fix ? issue(error.code, error.message, error.fix) : publicError(error)), true);
}
