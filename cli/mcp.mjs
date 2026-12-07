import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { issue, publicError } from '../server/errors.mjs';
import { defaultDirectory } from '../server/config.mjs';
import { hopperEnv } from '../src/env.mjs';
import { connect, modelOptions, openService } from './runtime.mjs';
import { actionOps } from '../src/mcp-ops.mjs';
import { desktopToolReply, withDesktopTools } from '../src/desktop/tools.mjs';

const string = { type: 'string' };
const object = { type: 'object' };
const source = { url: string, sessionId: string };
const sessionSource = 'Pass exactly one of url and sessionId. After opening a page, pass its sessionId and omit url.';
const point = { type: 'object', required: ['x', 'y'], properties: { x: { type: 'number' }, y: { type: 'number' } }, additionalProperties: false };
const jsonAnswer = 'For a JSON request, copy answer as-is into your final reply. Output only its JSON value, with no Markdown fence or surrounding prose.';
const requiredPages = 'Load named pages in order and check visited.';
const actions = { op: { enum: actionOps }, label: string, ref: string, id: { type: 'integer', minimum: 1 },
  url: string, value: { type: ['string', 'number', 'boolean'] }, key: string, at: point, to: point, toRef: string, suffix: string,
  dx: { type: 'number' }, dy: { type: 'number' } };
const intents = { type: 'array', minItems: 1, maxItems: 100, items: {
  type: 'object', required: ['op', 'id', 'value'], properties: {
    op: { enum: ['fill', 'choose', 'check', 'date', 'upload'] }, id: { type: 'integer', minimum: 1 },
    value: { type: ['string', 'number', 'boolean'] }, key: { enum: ['resume', 'photo'] },
  },
} };
const tool = (name, description, properties, required = []) => ({
  name: 'hopper_' + name, description, inputSchema: { type: 'object', properties, required, additionalProperties: false },
});
const completion = { sessionId: string, claim: { enum: ['done', 'unknown'] },
  step: { ...string, maxLength: 200 }, preview: { ...string, maxLength: 200 }, fields: { type: 'array', maxItems: 24,
    items: { type: 'object', required: ['value'], additionalProperties: false, properties: {
      id: actions.id, ref: string, label: string, value: actions.value,
    } } } };
const tools = [
  tool('snapshot', 'Open or inspect a browser page. ' + sessionSource + ' The first reply shows the compiled page with visible labels and refs. Later replies show changes. Use reset for a fresh view, or focus to read a region. Set adapter to extension with url for an already attached tab. Example {"url":"http://127.0.0.1:8765/"}',
    { ...source, adapter: { enum: ['extension', 'playwright'] }, detail: { enum: ['brief', 'normal', 'full'] }, focus: string, reset: { type: 'boolean' }, deep: { type: 'boolean' } }),
  tool('execute', 'Run guarded async JavaScript. ' + sessionSource + ' Use page.getByLabel, getByRole, getByText, getByPlaceholder, locator, frameLocator, or getByRef("n42") with a ref from the snapshot. ' +
    'Locators support click, fill, check, selectOption({label}), setInputFiles(approved filename), press, hover, dragTo, fillRichText(bold, suffix), waitFor and inputValue. ' +
    'Use getByTestId, locator.all(), filter({hasText}), waitForSelector or waitForURL as needed. evaluate and evaluateAll read bounded, read-only copies of visible elements. ' +
    'For a dropdown, use page.getByRole("combobox", {name:"Country"}).selectOption({label:"Canada"}). ' +
    'Use return await see("full") to inspect a newly opened step, find({text, role}) to locate visible items, and read(ref) or locator.innerText() to read them. ' +
    'Use dragTo(destination, {placement:"before"}) or placement:"after" on handles in the same sortable list. Verify item order in the action proof or with locator.allInnerTexts() before leaving the step. ' +
    'Await browser operations and return requested values as JSON. Check field edits with await done({fields:[{label:"Name",value:"Avery"}]}). ' +
    'In a wizard, verify fields before leaving each step using action read-back or await expect(locator).toHaveValue(value). At the destination, use await done({step:"Review"}) with the visible step name or pass the open preview title. ' +
    'Read task values with input(name) and page values with locators. Reuse a saved planId with optional inputs. ' +
    'Use rebase for a revised URL on the same origin and repair:true for one configured model request. ' +
    'Example {"sessionId":"id","code":"await page.getByRole(\\"button\\", {name:\\"Move Pack\\"}).dragTo(page.getByRole(\\"button\\", {name:\\"Move Ship\\"}), {placement:\\"before\\"});"}',
    { ...source, code: { ...string, maxLength: 12000 }, planId: string, inputs: object, rebase: { type: 'boolean' },
      repair: { anyOf: [{ const: true }, { type: 'object', required: ['step', 'target'], additionalProperties: false,
        properties: { step: string, target: { type: 'object', required: ['name', 'path'], additionalProperties: false,
          properties: { name: string, path: string } } } }] } }),
  tool('done', 'Record a browser completion claim. Supply expected values for fields that are visible now. For a field-only task, omit step and preview. ' +
    'In a wizard, verify fields before leaving each step, then pass the visible destination step name or open preview title. Hopper returns done or unknown for the supplied checks and the write fence. Report that verdict. ' +
    'Example {"sessionId":"id","fields":[{"label":"Name","value":"Avery"}]}', completion, ['sessionId']),
  tool('see', 'Open or inspect a page. Use focus with a reference or visible text for a targeted read.',
    { ...source, keepOpen: { type: 'boolean', default: true }, detail: { enum: ['brief', 'normal', 'full'] }, focus: string,
      deep: { type: 'boolean', description: 'Inspect covered controls, closed options, hover menus and likely button effects.' } }),
  tool('act', 'Batch actions from a URL or session. Use visible labels, refs or IDs. For a GET search, use follow on the search field with the query as value. ' +
    'Choose a native or custom dropdown by label. Use rich_text with value for bold text and suffix for plain text. Use reorder with a drag-handle ref, toRef and value before or after. ' +
    'In Excalidraw, use canvas_text with value and optional at, or canvas_shape with value rectangle, ellipse or diamond and at/to. These verify existing edits on retry. ' +
    requiredPages,
    { sessionId: string, ...actions, actions: { type: 'array', minItems: 1, maxItems: 24,
      items: { type: 'object', required: ['op'], properties: actions, additionalProperties: false } }, intents }),
  tool('screenshot', 'Open or inspect a page as an image. The response includes the session ID and coordinate space.',
    { ...source, width: { type: 'integer', minimum: 240, maximum: 1800 },
      height: { type: 'integer', minimum: 240, maximum: 1800 }, format: { enum: ['jpeg', 'png'] } }),
  tool('point', 'Find a visible label by DOM or OCR for coordinate actions.',
    { sessionId: string, target: string, cloud: { type: 'boolean' } }, ['sessionId', 'target']),
  tool('code', "Run guarded JavaScript from a URL or session. Use page.locator, getByRole, getByLabel, getByText, frameLocator or act. Locator reads include innerText(), allInnerTexts(), field() and inputValue(). " +
    requiredPages + ' For JSON questions, return the requested keys from the script and copy the result as bare JSON.',
    { ...source, code: string }, ['code']),
  tool('finish', 'Check a browser completion claim against current field values and the visible step. Supply the expected values from the task. Use the returned done or unknown status.',
    completion, ['sessionId']),
  tool('run', 'Use first for forms and multi-page tasks. For automatic form filling, pass data with scalar values keyed by visible label. Use ordered steps for clicks, GET searches, navigation and field edits. For branches or dependent reads, use guarded code and return the value. ' +
    requiredPages + ' Set requiredVisits to ordered URLs, paths or titles. Use schema to extract from the final page. ' + jsonAnswer,
    { ...source, goal: string, data: object, stopAt: { const: 'submit' }, schema: object,
      requiredVisits: { type: 'array', maxItems: 24, items: string },
      steps: { type: 'array', minItems: 1, maxItems: 24, items: { type: 'object', required: ['op'], properties: actions } },
      code: string,
      sources: { type: 'array', items: string }, limit: { type: 'integer', minimum: 1, maximum: 40 }, criteria: object }, ['goal']),
  tool('extract', 'Read JSON and proof from a URL or session using a JSON Schema. Use the visible label for field names. ' + jsonAnswer,
    { ...source, schema: object }, ['schema']),
  tool('runs', 'List runs or read a run by ID. Set task for background runs.',
    { id: string, limit: { type: 'integer', minimum: 1, maximum: 20 }, task: { type: 'boolean' } }),
];
const versions = new Set(['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25']);

function clip(text, limit) {
  return text.length <= limit ? text : text.slice(0, limit) + '\n[More in the run trace]';
}

const withoutTiming = ({ timing, timings, ...receipt }) => receipt;

function render(verb, result) {
  const { ok, data, needs, run, error, visited } = result;
  const proof = result.proof.map(withoutTiming);
  const info = { ok, run, error: error ?? undefined };
  if (needs.length) {
    info.needs = needs.slice(0, 12).map(need => need.kind === 'action_approval' ? need :
      clip(typeof need === 'string' ? need : need.question ?? need.field ?? '', 160));
    if (needs.length > 12) info.totalNeeds = needs.length;
  }
  if (verb === 'see' && data) {
    return clip(data.text, 18000) + '\n' + (data.sessionId ? 'Session ' + data.sessionId : '') +
      (visited?.length ? '\nvisited ' + JSON.stringify(visited) : '') +
      (info.error ? '\n' + JSON.stringify(info.error) : '');
  }
  if (verb === 'snapshot') return JSON.stringify({ sessionId: data?.sessionId, url: data?.url, title: data?.title,
    ...(data?.text === undefined ? { diff: data?.diff } : { view: data.text }), visited, error: info.error });
  if (verb === 'act' && data) {
    return JSON.stringify({ sessionId: data.sessionId, url: data.url, view: data.view || undefined, diff: data.view ? undefined : data.diff || undefined, proof,
      visited, guard: data.guard, needs: info.needs, error: info.error });
  }
  if (verb === 'execute') {
    const statements = data?.statements?.map(row => ({ ...row, operations: row.operations.map(withoutTiming) }));
    return JSON.stringify({ ...data, view: data?.view || undefined, statements,
      failure: data?.failure && withoutTiming(data.failure), proof, visited, needs: info.needs, error: info.error });
  }
  if (verb === 'finish' || verb === 'done') return JSON.stringify({ sessionId: data?.sessionId, ...data?.result, error: info.error });
  if (verb === 'code' || verb === 'point') {
    return JSON.stringify({ sessionId: data?.sessionId, url: data?.url, result: data?.result,
      ...(verb === 'code' && data?.result == null && { view: data?.view || undefined, diff: data?.view ? undefined : data?.diff || undefined }),
      visited: verb === 'code' ? visited : undefined, guard: data?.guard, proof, needs: info.needs, error: info.error });
  }
  if (verb === 'run') {
    info.visited = visited;
    info.data = data && { sessionId: data.sessionId, status: data.status, url: data.url, stop: data.stop?.label,
      step: data.stop?.step, values: data.values, view: data.view && clip(data.view, 2400),
      ...(data.cache && { cache: data.cache }) };
    const extracts = proof.filter(row => row.path !== undefined);
    if (extracts.length) info.sources = extracts.slice(0, 18).map(row => ({
      path: row.path, text: clip(row.text ?? '', 160), node: row.node?.backendNodeId,
    }));
    if (extracts.length > 18) info.totalSources = extracts.length;
    const fields = proof.filter(row => row.match !== undefined);
    info.proof = { matched: fields.filter(row => row.match).length, fields: fields.length,
      safetyVerified: proof.find(row => 'safetyVerified' in row)?.safetyVerified ?? data?.guard?.safetyVerified };
  }
  const serialized = JSON.stringify(info);
  if (serialized.length <= 8000) return serialized;
  return JSON.stringify({ ok, run, visited: info.visited, error: info.error, summary: 'Open the run trace for the full result.' });
}

const content = (text, isError = false) => ({ content: [{ type: 'text', text }], ...(isError && { isError }) });
const requestError = (code, message) => Object.assign(Error(message), { rpcCode: code });

export async function mcp(flags) {
  let server;
  let client;
  const base = hopperEnv('HOPPER_URL');
  const start = () => client ??= (async () => {
    if (base && !flags.offline) {
      if (flags.headed) throw Error('--headed requires Hopper to start its own browser.');
      return connect(base);
    }
    const directory = flags.offline ? join(await defaultDirectory(), 'offline') : undefined;
    server = await openService({ ...modelOptions(flags), directory, port: flags.port === undefined ? 0 : Number(flags.port) },
      { offline: flags.offline, headed: flags.headed });
    console.error('Hopper dashboard ' + server.url + ' (token file ' + server.tokenPath + ')');
    return connect(server.url, server.tokenPath);
  })();

  const desktop = flags.desktop && await (await import('../src/desktop/open.mjs')).openDesktop(flags.desktop, flags);
  const browser = hopperToolCall(start, () => server?.url ?? base);
  const definitions = desktop ? withDesktopTools(tools) : flags['legacy-tools'] ? tools : programTools;
  const call = request => {
    if (desktop && !definitions.some(({ name }) => name === request?.name)) throw requestError(-32602, 'Unknown Hopper tool.');
    return desktop && request.arguments?.target === 'desktop' &&
      !(request.name === 'hopper_point' && request.arguments.sessionId)
      ? desktopToolReply(desktop, request.name, request.arguments) : browser(request);
  };
  try {
    if (flags.eager) await start();
    return await serveMcp(process.stdin, process.stdout, definitions, call, { signals: true });
  } finally {
    await Promise.all([server?.close(), desktop?.close()]);
  }
}

export const agentTools = tools.filter(({ name }) => name !== 'hopper_runs');
export const programTools = tools.filter(({ name }) => ['hopper_snapshot', 'hopper_execute', 'hopper_done'].includes(name));

export function hopperToolCall(connectClient, endpoint, onResult) {
  async function runs(args, advanced, endpoint) {
    const { id, limit = 10, task = false } = args;
    if (!Number.isInteger(limit) || limit < 1 || limit > 20 || id !== undefined && typeof id !== 'string' || typeof task !== 'boolean') {
      return content(JSON.stringify(issue('invalid_request', 'Invalid run ID, task option or limit.', 'Use a string ID and a limit between 1 and 20.')), true);
    }
    const summarize = row => ({ id: row.id, kind: row.kind, status: row.status,
      url: endpoint + (task ? '/#tasks/' : '/#runs/') + encodeURIComponent(row.id),
      ...(task && { progress: row.progress, questions: row.answersNeeded?.length, error: row.error &&
        issue(row.error.code ?? 'goal_incomplete', row.error.message) }) });
    if (id) return content(JSON.stringify(summarize(await (task ? advanced.tasks : advanced.runs).get(id))));
    const rows = task ? (await advanced.tasks.list()).tasks : (await advanced.runs.list({ limit })).runs;
    return content(JSON.stringify({ runs: rows.slice(0, limit).map(summarize) }));
  }

  return async function call({ name, arguments: args = {} } = {}) {
    if (!tools.some(tool => tool.name === name)) throw requestError(-32602, 'Unknown Hopper tool.');
    if (!args || typeof args !== 'object' || Array.isArray(args)) throw requestError(-32602, 'Provide a tool arguments object.');
    try {
      const { api, advanced } = await connectClient();
      const verb = name.slice(7);
      if (verb === 'runs') return runs(args, advanced, endpoint()).catch(toolError);
      const result = verb === 'see' ? await api.see({ ...args, interactive: true }) :
        verb === 'act' && args.intents && args.actions === undefined && args.op === undefined ? await api.act(args.sessionId, args.intents) :
        ['snapshot', 'act', 'code', 'execute', 'screenshot', 'point', 'finish', 'done'].includes(verb) ? await api.interact(verb, args) :
        verb === 'run' ? await api.run(args.goal, args) : await api.extract(args, args.schema);
      onResult?.(verb, args, result);
      if (verb === 'screenshot' && result.ok) {
        const { image, mimeType, width, height } = result.data.result;
        return { content: [
          { type: 'image', data: image, mimeType },
          { type: 'text', text: JSON.stringify({ sessionId: result.data.sessionId, url: result.data.url, width, height }) },
        ] };
      }
      if (Object.hasOwn(result, 'answer')) {
        const { answer, visited } = result;
        const sessionId = verb === 'run' ? result.data?.sessionId : undefined;
        return { ...content(JSON.stringify({ answer, visited, sessionId })), structuredContent: result };
      }
      if (verb === 'extract') return { ...content(JSON.stringify({ error: result.error, missing: result.needs }), true), structuredContent: result };
      return content(render(verb, result), !result.ok);
    } catch (error) { return toolError(error); }
  };

}

export async function serveMcp(input, output, definitions, call, { signals = false } = {}) {
  let initialized = false;
  async function dispatch({ method, params }) {
    if (method === 'initialize') {
      initialized = true;
      return { protocolVersion: versions.has(params?.protocolVersion) ? params.protocolVersion : '2025-11-25',
        capabilities: { tools: {} }, serverInfo: { name: 'hopper', version: '0.1.0' } };
    }
    if (method === 'ping') return {};
    if (!initialized) throw requestError(-32002, 'Initialize the MCP connection first.');
    if (method === 'tools/list') return { tools: definitions };
    if (method === 'tools/call') return call(params);
    throw requestError(-32601, 'MCP method was not found.');
  }

  const lines = createInterface({ input, crlfDelay: Infinity });
  const active = new Set();
  const send = (id, fields) => output.write(JSON.stringify({ jsonrpc: '2.0', id, ...fields }) + '\n');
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
  if (signals) {
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  }
  try {
    for await (const line of lines) {
      if (!line.trim()) continue;
      const pending = receive(line);
      active.add(pending);
      pending.finally(() => active.delete(pending)).catch(() => {});
    }
    await Promise.allSettled(active);
  } finally {
    if (signals) {
      process.removeListener('SIGINT', stop);
      process.removeListener('SIGTERM', stop);
    }
  }
}

function toolError(error) {
  return content(JSON.stringify(error.fix ? issue(error.code, error.message, error.fix) : publicError(error)), true);
}
