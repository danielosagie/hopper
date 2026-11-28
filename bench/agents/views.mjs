import { spawn } from 'node:child_process';
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { getEncoding } from 'js-tiktoken';
import { swapReady } from '../../src/timing.mjs';
import { poll } from './audit.mjs';
import { apps } from './replay.mjs';
import { origin, tasks } from './tasks.mjs';

const [scratch, chromium] = process.argv.slice(2);
if (!scratch || !chromium) throw Error('Provide the benchmark directory and Chromium executable path.');
const directory = resolve(scratch);
const local = name => fileURLToPath(new URL(name, import.meta.url));
const tokenizer = getEncoding('o200k_base');
const count = value => tokenizer.encode(value).length;
const urls = new Set(tasks.flatMap(task => (task.visits ?? [task.path]).map(path => new URL(path, apps[task.app]?.mirror ?? origin).href)));
const results = new Map([...urls].map(url => [url, { url }]));

async function measure(tool) {
  const output = join(directory, 'views', tool);
  await mkdir(output, { recursive: true });
  await rm(join(output, 'worker-ready'), { force: true });
  const socketDirectory = await mkdtemp(join(tmpdir(), 'hopper-views-'));
  const socketPath = join(socketDirectory, 'mcp.sock');
  await swapReady();
  const worker = spawn('unshare', ['-Urnp', '--mount-proc', '--fork', '--kill-child',
    local('isolated.sh'), local('worker.mjs'), tool, 'views', output, directory, join(directory, 'replay'), resolve(chromium), socketPath],
    { stdio: ['ignore', 'ignore', 'inherit'], env: { PATH: process.env.PATH, LANG: 'C.UTF-8', DO_NOT_TRACK: '1' } });
  const closed = new Promise(resolve => worker.once('close', resolve));
  let socket;
  try {
    await Promise.race([
      poll(() => access(join(output, 'worker-ready')).then(() => true, () => false), 240000),
      closed.then(code => { throw Error(tool + ' worker exited before initialization: ' + code); }),
    ]);
    socket = createConnection(socketPath);
    const lines = createInterface({ input: socket })[Symbol.asyncIterator]();
    let id = 0;
    async function rpc(method, params) {
      socket.write(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) + '\n');
      for (;;) {
        const { value, done } = await lines.next();
        if (done) throw Error('MCP connection closed');
        const row = JSON.parse(value);
        if (row.id !== id) continue;
        if (row.error) throw Error(JSON.stringify(row.error));
        return row.result;
      }
    }
    async function call(name, args) {
      const result = await rpc('tools/call', { name, arguments: args });
      const text = result.content.filter(c => c.type === 'text').map(c => c.text).join('\n');
      if (result.isError) throw Error(text);
      return text;
    }
    await rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {},
      clientInfo: { name: 'hopper-view-benchmark', version: '1.0.0' } });
    socket.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    for (const url of urls) {
      const row = results.get(url);
      try {
        if (tool === 'hopper') {
          for (const detail of ['brief', 'normal', 'full']) {
            row[detail] = count(await call('hopper_see', { url, detail, keepOpen: false }));
          }
        } else {
          await call('browser_navigate', { url });
          const snapshot = await call('browser_snapshot', {});
          row.playwright = count(snapshot);
        }
      } catch (error) { row[tool + 'Error'] = String(error).slice(0, 320); }
      await writeFile(join(directory, 'view-tokens.json'), JSON.stringify([...results.values()], null, 2) + '\n');
    }
  } finally {
    socket?.end();
    if (worker.exitCode === null) worker.kill('SIGKILL');
    await closed;
    await rm(socketDirectory, { recursive: true, force: true });
  }
}

for (const tool of ['hopper', 'playwright']) await measure(tool);
