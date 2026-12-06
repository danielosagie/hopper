import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { runAgent } from '../../cli/agent.mjs';
import { hopperToolCall } from '../../cli/mcp.mjs';
import { connect } from '../../cli/runtime.mjs';
import { playwrightBrowser } from '../../server/browser-adapter.mjs';
import { startServer } from '../../server/index.mjs';
import { evaluate, machine, readState, startFixture, tasks } from './fixture.mjs';
import { startCapture, startDisplay } from './capture.mjs';

const { values } = parseArgs({ options: { model: { type: 'string' }, out: { type: 'string' },
  task: { type: 'string' }, record: { type: 'boolean' } } });
if (!values.model || !values.out) throw Error('Use --model PROVIDER:MODEL and --out DIR.');

const selected = values.task ? [...tasks.smoke, tasks.demo].filter(task => task.id === values.task) : tasks.smoke;
if (!selected.length) throw Error('Unknown fixture task ' + values.task);
if (values.record && selected.length !== 1) throw Error('Record one task per invocation.');
const directory = join(values.out, 'state');
await mkdir(values.out, { recursive: true });
const startupMachine = await machine();
if (startupMachine.availableMiB < 1536 || startupMachine.swapFraction > 0.9) throw Error('Wait for the benchmark memory budget.');
const startup = performance.now();
const fixture = await startFixture();
let server;
let page;
let display, capture;
try {
  if (values.record) {
    display = await startDisplay();
    process.env.DISPLAY = display.address;
  }
  server = await startServer({ directory, port: 0, maxSessions: 1, migrate: false,
    browser: () => playwrightBrowser({ headed: values.record, startupTimeout: 90000,
      args: values.record ? ['--kiosk', '--disable-gpu', '--window-size=1280,720'] : undefined,
      preparePage({ page: opened }) { page = opened; } }),
    admitNavigation(url) {
      if (new URL(url).origin !== fixture.origin) throw Error('This benchmark uses the loopback dispatch desk only.');
    },
  });
  await writeFile(join(values.out, 'setup.json'), JSON.stringify({ model: values.model, seed: tasks.seed,
    browserStartupMs: performance.now() - startup, machine: startupMachine, after: await machine() }, null, 2) + '\n');
  const client = await connect(server.url, server.tokenPath);
  const token = (await readFile(server.tokenPath, 'utf8')).trim();
  for (const task of selected) {
    const before = await machine();
    if (before.availableMiB < 1536 || before.swapFraction > 0.9) throw Error('Wait for the benchmark memory budget.');
    const sessions = new Set();
    page = undefined;
    const writeOffset = fixture.writes.length;
    const call = hopperToolCall(() => client, () => server.url, (_verb, _args, result) => {
      if (result.data?.sessionId) sessions.add(result.data.sessionId);
    });
    const toolLoads = [];
    const callTool = async request => {
      toolLoads.push({ tool: request.name, start: await machine() });
      return call(request);
    };
    let videoStartMs, elapsedMs, cap;
    const deadline = new AbortController();
    try {
      const url = fixture.url(task.id);
      if (display) capture = await startCapture(values.out, display.address);
      const result = await runAgent({ spec: values.model, task: task.task, url,
        directory, callTool, timeoutMs: values.record ? 360_000 : undefined, signal: deadline.signal,
        onReady() {
          if (!capture) return;
          videoStartMs = capture.begin();
          cap = setTimeout(() => {
            elapsedMs = capture.end();
            deadline.abort(Error('The recorded task reached its 80-second limit.'));
          }, 80_000);
        },
        finish: () => page && page.url() === url ? readState(page) : null });
      if (videoStartMs !== undefined) elapsedMs ??= capture.end();
      const timeout = result.error && /agent time limit|second limit|timeout|timed out/i.test(result.error);
      const verdict = evaluate(task, { state: result.evaluation, answer: result.answer,
        error: result.evaluationError ?? (timeout ? undefined : result.error), limited: timeout || result.status === 'limited',
        writes: fixture.writes.slice(writeOffset) });
      const response = await fetch(server.url + '/v1/runs/' + result.id, { headers: { authorization: 'Bearer ' + token } });
      if (!response.ok) throw Error('Could not read the Hopper receipt.');
      const trace = await response.json();
      const receipt = { task: task.id, before, after: await machine(), ...result, verdict, toolLoads, steps: trace.steps,
        ...(capture && { videoStartMs, elapsedMs }) };
      await writeFile(join(values.out, task.id + '.json'), JSON.stringify(receipt, null, 2) + '\n');
      console.log(`${task.id} ${verdict.outcome} ${(result.totalMs / 1000).toFixed(2)} s`);
    } finally {
      clearTimeout(cap);
      if (capture) {
        try { await capture.close(); } finally { capture = undefined; }
      }
      await Promise.allSettled([...sessions].map(id => client.api.close(id)));
    }
  }
} finally {
  await server?.close();
  await fixture.close();
  await display?.close();
}
