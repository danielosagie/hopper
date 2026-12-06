import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createWriteStream } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { machine, tasks } from './fixture.mjs';

const { positionals: [client], values } = parseArgs({ allowPositionals: true,
  options: { ref: { type: 'string', default: 'master' }, out: { type: 'string' }, local: { type: 'boolean' } } });
if (!['claude', 'codex'].includes(client) || !values.out) throw Error('Use claude|codex --out DIR.');
const cwd = resolve(values.out);
await mkdir(cwd, { recursive: true });
const env = { ...process.env, HOPPER_HOME: join(cwd, 'state'),
  CODEX_HOME: join(homedir(), '.codex-bench'), CLAUDE_CONFIG_DIR: join(homedir(), '.claude-bench'),
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', MCP_TIMEOUT: '300000' };
for (const key of ['CODEX_THREAD_ID', 'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY']) delete env[key];
const command = values.local ? process.execPath : 'npm';
const args = values.local ? [fileURLToPath(new URL('../../cli/hopper.mjs', import.meta.url))] :
  ['exec', '--yes', '--package=git+https://github.com/danielosagie/hopper.git#' + values.ref, '--', 'hopper'];
args.push('mcp', '--offline', '--no-model');
const config = { mcpServers: { hopper: { command, args, env: { NODE_DISABLE_COMPILE_CACHE: '1' } } } };
const configPath = join(cwd, '.mcp.json');
await writeFile(configPath, JSON.stringify(config, null, 2) + '\n');
const model = client === 'codex' ? 'gpt-6-luna' : 'claude-opus-5-5';
const params = client === 'codex' ? ['exec', '--json', '--ephemeral', '--skip-git-repo-check', '--ignore-user-config', '--ignore-rules',
  '-s', 'read-only', '--disable', 'shell_tool', '--disable', 'multi_agent', '--disable', 'apps', '--disable', 'plugins',
  '-c', 'web_search="disabled"', '-c', 'model_reasoning_effort="low"',
  '-c', 'mcp_servers.hopper.command=' + JSON.stringify(command), '-c', 'mcp_servers.hopper.args=' + JSON.stringify(args),
  '-c', 'mcp_servers.hopper.env.NODE_DISABLE_COMPILE_CACHE="1"',
  '-c', 'mcp_servers.hopper.startup_timeout_sec=300', '-c', 'mcp_servers.hopper.required=true',
  '-c', 'mcp_servers.hopper.default_tools_approval_mode="approve"', '-m', model, '-'] :
  ['-p', '--output-format', 'stream-json', '--verbose', '--strict-mcp-config', '--mcp-config', configPath,
    '--tools', '', '--allowedTools', 'mcp__hopper__*', '--setting-sources', '', '--no-session-persistence',
    '--effort', 'low', '--max-turns', '8', '--model', model];
const task = tasks.smoke[0];
const prompt = 'Use only the Hopper MCP tools. Open https://fixture.invalid/dispatch. ' + task.task;
const before = await machine();
if (before.availableMiB < 1536 || before.swapFraction > 0.9) throw Error('Wait for the benchmark memory budget.');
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
const timeLimit = setTimeout(() => { if (child.pid) try { process.kill(-child.pid, 'SIGKILL'); } catch {} }, 8 * 60_000);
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
const passed = status?.[0] === 0 && connected && calls.length > 0 && answer.trim() === task.answer;
const receipt = { client, model, config, fixture: task.id, before, after: await machine(), totalMs: performance.now() - start,
  status, error, connected, calls, answer, expected: task.answer, passed };
await writeFile(join(cwd, 'receipt.json'), JSON.stringify(receipt, null, 2) + '\n');
console.log(`${basename(cwd)} ${passed ? 'proven' : 'failed'} ${(receipt.totalMs / 1000).toFixed(2)} s`);
assert(passed, 'The model did not prove the fixture task through MCP.');
