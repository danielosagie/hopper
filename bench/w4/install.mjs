import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { machine } from './fixture.mjs';

const [ref = 'master', receipt = 'w4-runs/install.json'] = process.argv.slice(2);
const directory = await mkdtemp(join(tmpdir(), 'hopper-clean-install-'));
const cwd = join(directory, 'project');
await mkdir(cwd);
const command = ['env', 'NODE_DISABLE_COMPILE_CACHE=1', 'npm', 'exec', '--yes', '--package=git+https://github.com/danielosagie/hopper.git#' + ref,
  '--', 'hopper', 'mcp', '--offline', '--no-model', '--eager'];
const before = await machine();
if (before.availableMiB < 1536 || before.swapFraction > 0.9) throw Error('Wait for the benchmark memory budget.');
const start = performance.now();
const env = { ...process.env, HOPPER_HOME: join(directory, 'state'), PLAYWRIGHT_BROWSERS_PATH: join(directory, 'chromium'),
  npm_config_cache: join(directory, 'npm'), npm_config_update_notifier: 'false', npm_config_audit: 'false', npm_config_fund: 'false' };
delete env.HOPPER_CHROMIUM;
delete env.FC_CHROMIUM;
const child = spawn(command[0], command.slice(1), { cwd, env, detached: true });
const done = once(child, 'close');
done.catch(() => {});
child.stdin.on('error', () => {});
let stderr = '';
child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
let id = 0;
const stop = () => { if (child.pid) try { process.kill(-child.pid, 'SIGTERM'); } catch {} };
const timer = setTimeout(stop, 15 * 60_000);
async function rpc(method, params) {
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) + '\n');
  const line = await lines.next();
  if (line.done) throw Error('MCP closed before replying to ' + method + '.');
  const reply = JSON.parse(line.value);
  if (reply.id !== id || reply.error) throw Error('Unexpected MCP reply to ' + method + '.');
  return reply.result;
}

let startupMs, setup, tools, firstTool, error;
try {
  setup = await rpc('initialize', { protocolVersion: '2025-11-25' });
  startupMs = performance.now() - start;
  tools = (await rpc('tools/list')).tools.map(({ name }) => name);
  const toolStart = performance.now();
  const result = await rpc('tools/call', { name: tools.includes('hopper_snapshot') ? 'hopper_snapshot' : 'hopper_see',
    arguments: { url: 'https://fixture.invalid/wizard' } });
  firstTool = { ms: performance.now() - toolStart, result };
  if (result.isError || !JSON.stringify(result).includes('Item details')) throw Error('Managed Chromium did not read the fixture.');
} catch (failure) {
  error = failure.message;
  process.exitCode = 1;
} finally {
  clearTimeout(timer);
  child.stdin.end();
  const stopped = setTimeout(stop, 10_000);
  const status = await done.catch(failure => [null, failure.message]);
  clearTimeout(stopped);
  const output = { ref, command, cwd, startupMs, setup, tools, firstTool, error, status, stderr,
    runtimeMs: performance.now() - start, before, after: await machine() };
  await writeFile(resolve(receipt), JSON.stringify(output, null, 2) + '\n');
  console.log(JSON.stringify({ ref, startupMs, firstToolMs: firstTool?.ms, status, error }));
}
