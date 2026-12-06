import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createWriteStream } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { machine, tasks, waitForMachine } from './fixture.mjs';

const { positionals: [client], values } = parseArgs({ allowPositionals: true,
  options: { ref: { type: 'string', default: 'master' }, out: { type: 'string' }, local: { type: 'boolean' } } });
if (!['claude', 'codex'].includes(client) || !values.out) throw Error('Use claude|codex --out DIR.');
const cwd = resolve(values.out);
await mkdir(cwd, { recursive: true });
const env = { ...process.env, HOPPER_HOME: join(cwd, 'state'),
  CODEX_HOME: join(homedir(), '.codex-bench'), CLAUDE_CONFIG_DIR: join(homedir(), '.claude-bench'),
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' };
for (const key of ['CODEX_THREAD_ID', 'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY']) delete env[key];
const readme = await readFile(new URL('../../README.md', import.meta.url), 'utf8');
const config = JSON.parse(readme.match(/^```json\n([\s\S]*?)^```/m)[1]);
const toml = readme.match(/^```toml\n([\s\S]*?)^```/m)[1];
const claudeStartup = readme.match(/^MCP_CONNECT_TIMEOUT_MS=(\d+) MCP_TIMEOUT=(\d+) claude$/m);
if (client === 'claude') {
  env.MCP_CONNECT_TIMEOUT_MS = claudeStartup[1];
  env.MCP_TIMEOUT = claudeStartup[2];
}
const settings = config.mcpServers.hopper;
assert(toml.includes(`command = ${JSON.stringify(settings.command)}`));
assert.deepEqual(JSON.parse(toml.match(/^args = (.*)$/m)[1]), settings.args);
const startupTimeout = Number(toml.match(/^startup_timeout_sec = (\d+)$/m)[1]);
const toolTimeout = Number(toml.match(/^tool_timeout_sec = (\d+)$/m)[1]);
const required = toml.match(/^required = (true|false)$/m)[1];
const approvalMode = toml.match(/^default_tools_approval_mode = ("[^"]+")$/m)[1];
for (const [key, value] of Object.entries(settings.env)) assert(toml.includes(key + ' = ' + JSON.stringify(value)));
if (values.local) {
  settings.command = process.execPath;
  settings.args = [fileURLToPath(new URL('../../cli/hopper.mjs', import.meta.url)), ...settings.args.slice(settings.args.indexOf('mcp'))];
} else {
  settings.args = settings.args.map(arg => arg.startsWith('--package=') ? arg.replace(/#master$/, '#' + values.ref) : arg);
}
const configPath = join(cwd, '.mcp.json');
await writeFile(configPath, JSON.stringify(config, null, 2) + '\n');
const model = client === 'codex' ? 'gpt-6-luna' : 'claude-opus-5-5';
const params = client === 'codex' ? ['exec', '--json', '--ephemeral', '--skip-git-repo-check', '--ignore-user-config', '--ignore-rules',
  '-s', 'read-only', '--disable', 'shell_tool', '--disable', 'multi_agent', '--disable', 'apps', '--disable', 'plugins',
  '-c', 'web_search="disabled"', '-c', 'model_reasoning_effort="low"',
  '-c', 'mcp_servers.hopper.command=' + JSON.stringify(settings.command), '-c', 'mcp_servers.hopper.args=' + JSON.stringify(settings.args),
  ...Object.entries(settings.env).flatMap(([key, value]) => ['-c', 'mcp_servers.hopper.env.' + key + '=' + JSON.stringify(value)]),
  '-c', 'mcp_servers.hopper.startup_timeout_sec=' + startupTimeout, '-c', 'mcp_servers.hopper.tool_timeout_sec=' + toolTimeout,
  '-c', 'mcp_servers.hopper.required=' + required,
  '-c', 'mcp_servers.hopper.default_tools_approval_mode=' + approvalMode, '-m', model, '-'] :
  ['-p', '--output-format', 'stream-json', '--verbose', '--strict-mcp-config', '--mcp-config', configPath,
    '--tools', '', '--allowedTools', 'mcp__hopper__*', '--setting-sources', '', '--no-session-persistence',
    '--effort', 'low', '--max-turns', '8', '--model', model];
const task = tasks.smoke[0];
const prompt = 'Use only the Hopper MCP tools. Open https://fixture.invalid/dispatch. ' + task.task;
const before = await waitForMachine();
const start = performance.now();
const child = spawn(client, params, { cwd, env, detached: true });
const finished = once(child, 'close');
finished.catch(() => {});
child.stdin.on('error', () => {});
child.stdin.end(prompt + '\n');
const output = createWriteStream(join(cwd, 'events.jsonl'));
const errorLog = createWriteStream(join(cwd, 'stderr.log'));
child.stdout.pipe(output);
child.stderr.pipe(errorLog);
let captured = '';
child.stdout.setEncoding('utf8').on('data', chunk => { captured += chunk; });
const deadline = (client === 'claude' ? Number(env.MCP_CONNECT_TIMEOUT_MS) : startupTimeout * 1000) + 120_000;
const timeLimit = setTimeout(() => { if (child.pid) try { process.kill(-child.pid, 'SIGKILL'); } catch {} }, deadline);
let status, error;
try { status = await finished; }
catch (failure) { error = failure.message; }
finally { clearTimeout(timeLimit); }
const events = captured.split('\n').filter(Boolean).flatMap(line => { try { return [JSON.parse(line)]; } catch { return []; } });
const claude = events.find(event => event.type === 'result');
const answer = (client === 'claude' ? claude?.result :
  events.findLast(event => event.type === 'item.completed' && event.item?.type === 'agent_message')?.item?.text) ?? '';
const calls = client === 'claude' ? events.flatMap(event => event.type === 'assistant' ? event.message.content : [])
  .filter(event => event.type === 'tool_use' && event.name.startsWith('mcp__hopper__')).map(event => event.name) :
  events.filter(event => event.type === 'item.completed' && event.item?.type === 'mcp_tool_call' &&
    event.item.server === 'hopper' && event.item.status === 'completed').map(event => event.item.tool);
const connected = client === 'claude' ? events.some(event =>
  event.type === 'system' && event.subtype === 'init' && event.model === model &&
  event.mcp_servers?.some(server => server.name === 'hopper' && server.status === 'connected')) : Boolean(calls.length);
const browserTools = new Set(['hopper_snapshot', 'hopper_execute', 'hopper_done']);
const passed = status?.[0] === 0 && connected && calls.length > 0 &&
  calls.every(name => browserTools.has(name.replace(/^mcp__hopper__/, ''))) && answer.trim() === task.answer;
const startup = client === 'claude' ? { connectTimeoutMs: Number(env.MCP_CONNECT_TIMEOUT_MS), serverTimeoutMs: Number(env.MCP_TIMEOUT) } :
  { startupTimeoutSec: startupTimeout, toolTimeoutSec: toolTimeout, required: JSON.parse(required), approvalMode: JSON.parse(approvalMode) };
const receipt = { client, model, config, startup, fixture: task.id, before, after: await machine(),
  totalMs: performance.now() - start, status, error, connected, calls, answer, expected: task.answer, passed };
await writeFile(join(cwd, 'receipt.json'), JSON.stringify(receipt, null, 2) + '\n');
console.log(`${basename(cwd)} ${passed ? 'proven' : 'failed'} ${(receipt.totalMs / 1000).toFixed(2)} s`);
assert(passed, 'The model did not prove the fixture task through MCP.');
