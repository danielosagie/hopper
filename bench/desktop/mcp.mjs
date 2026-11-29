import { createInterface } from 'node:readline';
import { Bridge, docker } from './container.mjs';

const target = process.argv[2];
if (!target || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(target)) throw Error('Pass a local desktop container name.');
const safe = await docker('inspect', '--type', 'container', '--format',
  '{{.HostConfig.NetworkMode}} {{index .Config.Labels "org.hopper.desktop"}} {{len .Mounts}}', target);
if (safe !== 'none benchmark 0') throw Error('Connect to an offline Hopper desktop container without host mounts.');

const string = { type: 'string' };
const integer = { type: 'integer' };
const scalar = { type: ['string', 'number'] };
const expectation = { type: 'object', properties: { id: integer, title: string, text: string,
  name: string, value: scalar, state: string }, additionalProperties: false };

const make = (name, method, description, properties, required = []) => ({
  name: 'hopper_desktop_' + name, method, description,
  inputSchema: { type: 'object', properties, required, additionalProperties: false },
});
const tools = [
  make('see', 'observe', 'Read the focused window or changes since an earlier revision. Use focus to find numbered controls.',
    { since: integer, limit: integer, focus: string, sheet: string, cell: string, slide: integer, detailFingerprint: string }),
  make('act', 'act', 'Apply one native action to the current window. Supply a tree change to verify when available.',
    { window: integer, id: integer, op: { enum: ['click', 'fill', 'set', 'key', 'type'] }, value: scalar, key: string,
      expect: expectation }, ['window', 'op']),
  make('document', 'document', 'Read or edit the focused LibreOffice document. Cell values and formulas are strings.',
    { window: integer, op: { enum: ['cell', 'replace', 'save'] }, sheet: string, cell: string, slide: integer, value: string,
      find: string }, ['window']),
  make('files', 'files', 'List files and folders under the task home.', { path: string }),
  make('get_skill', 'skill_get', 'Read a saved skill for the focused app.', { name: string }, ['name']),
  make('save_skill', 'skill_save', 'Save short steps for the focused app. Use labels in place of control numbers.',
    { name: string, steps: { type: 'array', items: string, minItems: 1, maxItems: 24 } }, ['name', 'steps']),
];

const bridge = new Bridge(target);
let initialized = false;
const versions = new Set(['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25']);
const reply = (id, payload) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, ...payload }) + '\n');
const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });

try {
  for await (const line of lines) {
    let request;
    try { request = JSON.parse(line); }
    catch { reply(null, { error: { code: -32700, message: 'Send one JSON-RPC message per line.' } }); continue; }
    if (!request || !Object.hasOwn(request, 'id')) continue;
    const { id, method, params } = request;
    if (method === 'initialize') {
      initialized = true;
      reply(id, { result: { protocolVersion: versions.has(params?.protocolVersion) ? params.protocolVersion : '2025-11-25',
        serverInfo: { name: 'hopper-desktop', version: '0.1.0' }, capabilities: { tools: {} } } });
    } else if (method === 'ping') reply(id, { result: {} });
    else if (!initialized) reply(id, { error: { code: -32002, message: 'Initialize the MCP connection first.' } });
    else if (method === 'tools/list') reply(id, { result: { tools: tools.map(({ method, ...tool }) => tool) } });
    else if (method === 'tools/call') {
      const tool = tools.find(tool => tool.name === params?.name);
      const args = params?.arguments ?? {};
      if (!tool || typeof args !== 'object' || Array.isArray(args) ||
          Object.keys(args).some(key => !(key in tool.inputSchema.properties))) {
        reply(id, { error: { code: -32602, message: 'Check the desktop tool name and arguments.' } });
        continue;
      }
      try {
        const result = await bridge.call(tool.method, args);
        delete result.id;
        reply(id, { result: { content: [{ type: 'text', text: JSON.stringify(result) }], isError: Boolean(result.error) } });
      } catch (error) {
        reply(id, { result: { content: [{ type: 'text', text: error.message }], isError: true } });
      }
    } else reply(id, { error: { code: -32601, message: 'MCP method was not found.' } });
  }
} finally {
  bridge.close();
}
