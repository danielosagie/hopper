import assert from 'node:assert/strict';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { homedir, loadavg } from 'node:os';
import { extname, resolve, sep } from 'node:path';
import { programTools, hopperToolCall } from '../../cli/mcp.mjs';
import { runAgentSession } from '../../cli/agent.mjs';
import { modelSpec } from '../../cli/agent-model.mjs';
import { connect } from '../../cli/runtime.mjs';
import { playwrightBrowser } from '../../server/browser-adapter.mjs';
import { startServer } from '../../server/index.mjs';

const [, , model, output, build] = process.argv;
const directory = resolve(output);
const distribution = resolve(build);
const origin = 'http://127.0.0.1:8765';
const loadStart = loadavg();
const start = performance.now();
const attempts = [];
const server = createServer(async (request, response) => {
  try {
    const address = new URL(request.url, origin);
    if (address.origin !== origin || request.method !== 'GET' && request.method !== 'HEAD') {
      attempts.push({ method: request.method, origin: address.origin });
      return response.writeHead(403).end();
    }
    const path = resolve(distribution, '.' + (address.pathname.startsWith('/assets/') ? address.pathname : '/index.html'));
    if (!path.startsWith(distribution + sep)) throw Error('Unexpected fixture path');
    response.setHeader('content-type', extname(path) === '.js' ? 'application/javascript' : 'text/html; charset=utf-8');
    response.end(request.method === 'GET' ? await readFile(path) : undefined);
  } catch {
    response.writeHead(404).end();
  }
});
server.on('connect', (_request, socket) => socket.destroy());
await new Promise((ready, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', ready);
});
await mkdir(directory, { recursive: true });
let page;
const api = await startServer({ directory, port: 0, maxSessions: 1, migrate: false,
  browser: () => playwrightBrowser({
    benchmark: { origins: [origin], proxyPort: server.address().port },
    startupTimeout: 120_000,
    async preparePage({ page: current }) {
      page = current;
      await page.setViewportSize({ width: 1100, height: 930 });
    },
  }),
  admitNavigation: address => {
    if (new URL(address).origin !== origin) throw Error('The worker serves only its loopback fixture.');
    return { benchmark: true };
  },
});
const client = await connect(api.url, api.tokenPath);
const invoke = hopperToolCall(() => client, () => api.url);
const results = [];
const scenarios = [
  {
    name: 'dispatch', path: '/dispatch',
    task: 'Prepare a workshop dispatch. Open and dismiss the desk notice. Refresh the roster and set Runner to Avery. Set the Contact in Work bay to Jordan and Storage bay to Casey. Choose Urgent priority, Lathe station, Midday pickup window, Bicycle courier, Gloves and Tape materials, Loading bay pickup point, North yard depot and Permit only road access. Open Review dispatch and confirm the current step is Ready. Do not submit anything.',
    expected: { priority: 'Urgent', step: 'Ready', runner: 'Avery', bay: 'Jordan', storage: 'Casey',
      station: 'Lathe', window: 'Midday', courier: 'Bicycle', materials: ['Gloves', 'Tape'],
      pickup: 'Loading bay', depot: 'North yard', road: 'Permit' },
  },
  {
    name: 'badge', path: '/badge',
    task: 'In the Badge editor, set Badge code to ORCHARD-17 and Valid through to December 18, 2026. Open Badge preview and verify it. Leave the preview open.',
    expected: { code: 'ORCHARD-17', date: [2026, 12, 18], preview: true },
  },
  {
    name: 'bulletin', path: '/bulletin',
    task: 'Update the library room bulletin. Make the words “Check windows” bold, followed by plain text “ before locking.”. Move Keys ahead of Compost using the sortable queue. Report the resulting queue, without leaving the page.',
    expected: { order: ['Keys', 'Compost', 'Lighting', 'Chairs'], html: '<p><strong>Check windows</strong> before locking.</p>' },
  },
];

for (const scenario of scenarios) {
  const at = performance.now();
  const load = loadavg();
  const trace = [];
  const url = origin + scenario.path;
  let sessionId;
  const call = async ({ name, arguments: args = {} }) => {
    const reply = await invoke({ name, arguments: { ...args,
      ...(args.url === undefined && args.sessionId === undefined && (sessionId ? { sessionId } : { url })) } });
    const lines = reply.content?.find(part => part.type === 'text')?.text ?? '';
    try { sessionId = JSON.parse(lines).sessionId ?? sessionId; }
    catch { sessionId = lines.match(/^Session (\S+)$/m)?.[1] ?? sessionId; }
    trace.push({ name, args, error: Boolean(reply.isError), result: lines });
    return reply;
  };
  try {
    const opened = await call({ name: 'hopper_snapshot', arguments: { detail: 'full' } });
    if (opened.isError) throw Error(opened.content[0].text);
    await page.waitForSelector('h1', { timeout: 30_000 });
    let claimed;
    if (model === 'test') {
      const act = async (args, check = true) => {
        const reply = await call({ name: 'hopper_act', arguments: args });
        const data = JSON.parse(reply.content[0].text);
        if (check) assert.equal(reply.isError, undefined, JSON.stringify(data));
        return data;
      };
      const execute = async code => {
        const reply = await call({ name: 'hopper_execute', arguments: { code } });
        const data = JSON.parse(reply.content[0].text);
        assert.equal(reply.isError, undefined, JSON.stringify(data));
        return data;
      };
      if (scenario.name === 'dispatch') {
        const initial = (await call({ name: 'hopper_see', arguments: { detail: 'full' } })).content[0].text;
        const [, runner] = initial.match(/^(n\d+) text Runner$/m);
        const { result: [{ id }] } = await execute('return await find({role:"textbox",text:"Runner",exact:true});');
        const contacts = [...initial.matchAll(/^(n\d+) text Contact$/gm)];
        assert.equal(contacts.length, 2, initial);
        const ambiguous = await act({ op: 'fill', label: 'Contact', value: 'X' }, false);
        assert.match(ambiguous.error.message, /Work bay.*Storage bay/);
        await act({ op: 'click', label: 'Open desk notice' });
        const covered = await act({ op: 'click', label: 'Refresh roster' }, false);
        assert.match(covered.error.message, /Covered by n\d+.*Click n\d+.*Dismiss notice/);
        await act({ op: 'click', label: 'Dismiss notice' });
        await act({ op: 'click', label: 'Refresh roster' });
        const proof = (await act({ op: 'fill', ref: runner, value: 'Avery' })).proof[0];
        assert.equal(proof.reResolved?.id, +id);
        await execute([
          'await page.getByRef("' + contacts[0][1] + '").fill("Jordan");',
          'await page.getByRef("' + contacts[1][1] + '").fill("Casey");',
          'await page.getByLabel("Priority").selectOption("Urgent");',
          'await page.getByRole("combobox", {name: "Station"}).selectOption({label: "Lathe"});',
          'await page.getByRole("combobox", {name: "Pickup window"}).selectOption({label: "Midday"});',
          'await page.getByRole("combobox", {name: "Courier"}).selectOption({label: "Bicycle"});',
          'await page.getByRole("combobox", {name: "Materials"}).selectOption({label: "Gloves"});',
          'await page.getByRole("combobox", {name: "Materials"}).selectOption({label: "Tape"});',
          'await page.getByRole("button", {name: "Pickup point"}).selectOption({label: "Loading bay"});',
          'await page.getByRole("combobox", {name: "Depot"}).selectOption({label: "North yard"});',
          'await page.getByRole("radio", {name: "Permit only"}).check();',
          'await page.getByRole("button", {name: "Review dispatch"}).click();',
        ].join('\n'));
        const unknown = await call({ name: 'hopper_finish', arguments: { step: 'Setup' } });
        assert.equal(JSON.parse(unknown.content[0].text).status, 'unknown');
        const done = await call({ name: 'hopper_done', arguments: { step: 'Ready', fields: [{ id: +id, value: 'Avery' }] } });
        assert.equal(JSON.parse(done.content[0].text).status, 'done', done.content[0].text);
        const codeError = await call({ name: 'hopper_code', arguments: { code: "return await page.evaluat(() => 1);" } });
        assert.match(codeError.content[0].text, /Unsupported page.evaluat.*Try.*page.evaluate/);
      } else if (scenario.name === 'bulletin') {
        await execute([
          'await page.getByLabel("Bulletin text").fillRichText("Check windows", " before locking.");',
          'await page.getByRole("button", {name: "Move Keys"}).dragTo(page.getByRole("button", {name: "Move Compost"}));',
        ].join('\n'));
      } else {
        const result = await execute([
          'const editor = page.frameLocator("iframe");',
          'await editor.getByPlaceholder("Enter badge code").fill("ORCHARD-17");',
          'await editor.getByLabel("Valid through").fill("12/18/2026");',
          'await editor.getByRole("button", {name: "Review badge"}).click();',
          'await expect(editor.getByRole("heading", {name: "Badge preview"})).toBeVisible();',
          'return await done({preview: "Badge preview", fields: [{label: "Badge code", value: "ORCHARD-17"}]});',
        ].join('\n'));
        assert.equal(result.result.status, 'done');
      }
      claimed = { answer: 'Done.' };
    } else {
      claimed = await runAgentSession(modelSpec(model), scenario.task + '\nStarting URL: ' + url, {
        tools: programTools, invoke: call, codexHome: resolve(homedir(), '.codex-bench'), maxSteps: 20,
        benchmarkMcpStartupSeconds: 300, signal: AbortSignal.timeout(300_000), ready() {},
        step(item) { trace.push(item); },
      });
    }
    const stateFrame = scenario.name === 'badge' ? page.frames().find(frame => frame.url() === origin + '/badge-editor') : page;
    const actual = await stateFrame.evaluate(() => window.fixtureState());
    const pass = Object.entries(scenario.expected).every(([key, value]) => JSON.stringify(actual[key]) === JSON.stringify(value));
    results.push({ scenario: scenario.name, pass, ...claimed, actual, expected: scenario.expected,
      ms: performance.now() - at, loadStart: load, loadEnd: loadavg(), trace });
  } catch (error) {
    results.push({ scenario: scenario.name, error: error.stack ?? error.message, ms: performance.now() - at,
      loadStart: load, loadEnd: loadavg(), trace });
  } finally {
    if (sessionId) await api.service.closeSession(sessionId);
  }
}
await api.close();
server.close();
const receipt = { model, loadStart, loadEnd: loadavg(), ms: performance.now() - start, attempts, results };
await writeFile(resolve(directory, 'receipt.json'), JSON.stringify(receipt, null, 2) + '\n');
console.log(JSON.stringify(results.map(({ scenario, pass, error, ms }) => ({ scenario, pass, error, ms }))));
if (attempts.length || results.some(result => !result.pass)) process.exitCode = 1;
