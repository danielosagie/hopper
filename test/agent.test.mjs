import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { modelSpec } from '../cli/agent-model.mjs';
import { programTools } from '../cli/mcp.mjs';
import { startServer } from '../server/index.mjs';
import { createHopperClient } from '../sdk/index.mjs';

const execute = promisify(execFile);
const cli = fileURLToPath(new URL('../cli/hopper.mjs', import.meta.url));

test('model specs keep the base URL path and port', () => {
  assert.deepEqual(modelSpec('openai:http://127.0.0.1:3201/custom/v1:lab/model'), {
    provider: 'openai', name: 'lab/model', endpoint: 'http://127.0.0.1:3201/custom/v1/chat/completions',
  });
  assert.throws(() => modelSpec('openai:https://user:pass@example.test/v1:model'), /Use openai/);
  assert.throws(() => modelSpec('openai:https://example.test/v1'), /Use openai/);
});

test('agent CLI uses a local OpenAI-compatible mock and makes its trace available to the dashboard', { timeout: 240000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'hopper-agent-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const inputs = [];
  const decisions = [
    { tool: 'hopper_snapshot', args: {} },
    { tool: 'hopper_execute', args: { code: 'return await page.getByRole("heading").innerText();' } },
    { tool: 'final', answer: 'Found the mock catalogue heading.' },
  ];
  const endpoint = createServer(async (request, response) => {
    try {
      assert.equal(request.url, '/v1/chat/completions');
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const input = JSON.parse(Buffer.concat(chunks));
      inputs.push(input);
      if (input.messages.length > 4) return response.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({
        error: { code: 'context_length_exceeded', message: 'The request exceeds the available context size.' },
      }));
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
        choices: [{ message: { content: JSON.stringify(decisions.shift()) } }],
        usage: { prompt_tokens: 21, completion_tokens: 9 },
      }));
    } catch (error) { response.writeHead(500).end(error.message); }
  });
  await new Promise(resolve => endpoint.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => endpoint.close(resolve)));
  const fixture = createServer((request, response) => {
    response.writeHead(200, { 'content-type': request.url === '/robots.txt' ? 'text/plain' : 'text/html' })
      .end(request.url === '/robots.txt' ? 'User-agent: *\nAllow: /' : '<title>Catalogue</title><h1>Mock catalogue</h1>');
  });
  await new Promise(resolve => fixture.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => fixture.close(resolve)));
  const url = 'http://127.0.0.1:' + fixture.address().port + '/';
  const service = await startServer({ directory, port: 0, migrate: false });
  t.after(() => service.close());
  const args = [cli, 'agent', '--model', 'openai:http://127.0.0.1:' + endpoint.address().port + ':mock',
    'Read the visible heading.', '--url', url];
  const { stdout } = await execute(process.execPath, args, { timeout: 200000, env: { ...process.env,
    HOPPER_HOME: directory, HOPPER_URL: service.url, HOPPER_OPENAI_API_KEY: '' } });
  const output = JSON.parse(stdout);
  assert.equal(output.status, 'completed');
  assert.equal(output.answer, 'Found the mock catalogue heading.');
  assert.equal(output.toolCalls, 2);
  assert.deepEqual(output.tokens, { input: 63, output: 27 });
  assert.equal(inputs[0].response_format.type, 'json_schema');
  assert.deepEqual(inputs[0].response_format.json_schema.schema.properties.tool.enum, [...programTools.map(tool => tool.name), 'final']);
  assert.match(inputs[1].messages.at(-1).content, /Mock catalogue/);
  assert.deepEqual(inputs.map(input => input.messages.length), [2, 4, 6, 4]);
  assert.deepEqual(inputs[3].messages, [...inputs[2].messages.slice(0, 2), ...inputs[2].messages.slice(-2)]);
  assert.deepEqual(inputs[3].response_format, inputs[0].response_format);
  assert.match(inputs[3].messages.at(-1).content, /Mock catalogue/);
  const token = (await readFile(service.tokenPath, 'utf8')).trim();
  const client = createHopperClient({ baseUrl: service.url, token });
  const run = await client.runs.get(output.id);
  assert.equal(run.agent.answer, output.answer);
  assert.deepEqual(run.steps.filter(step => step.tool).map(step => step.tool.name), ['hopper_snapshot', 'hopper_execute']);
  const listed = await client.runs.list({ kind: 'agent' });
  assert.deepEqual(listed.runs.map(row => row.id), [output.id]);
});

test('agent CLI sends MCP schemas and tool results through the Anthropic Messages API', { timeout: 240000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'hopper-anthropic-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const inputs = [];
  const endpoint = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    inputs.push({ path: request.url, headers: request.headers, body: JSON.parse(Buffer.concat(chunks)) });
    const first = inputs.length === 1;
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
      stop_reason: first ? 'tool_use' : 'end_turn', usage: { input_tokens: 21, output_tokens: 9 },
      content: first ? [{ type: 'tool_use', id: 'toolu1', name: 'hopper_snapshot',
        input: {} }] : [{ type: 'text', text: 'Found the listing wizard.' }],
    }));
  });
  await new Promise(resolve => endpoint.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => endpoint.close(resolve)));
  const args = [cli, 'agent', '--model', 'anthropic:fixture-model', 'Read the heading.',
    '--url', 'https://fixture.invalid/wizard', '--offline'];
  const env = { ...process.env, HOPPER_HOME: directory, ANTHROPIC_API_KEY: 'fixture-key',
    ANTHROPIC_BASE_URL: 'http://127.0.0.1:' + endpoint.address().port };
  const { stdout } = await execute(process.execPath, args, { timeout: 200000, env });
  const output = JSON.parse(stdout);
  assert.equal(output.status, 'completed');
  assert.equal(output.answer, 'Found the listing wizard.');
  assert.equal(output.toolCalls, 1);
  assert.deepEqual(output.tokens, { input: 42, output: 18 });
  assert.equal(inputs[0].path, '/v1/messages');
  assert.equal(inputs[0].headers['x-api-key'], 'fixture-key');
  assert.deepEqual(inputs[0].body.tools, programTools.map(({ name, description, inputSchema }) => ({
    name, description, input_schema: inputSchema,
  })));
  const [observation] = inputs[1].body.messages.at(-1).content;
  assert.equal(observation.tool_use_id, 'toolu1');
  assert.equal(observation.is_error, false);
  assert.match(observation.content[0].text, /Item details/);
});
