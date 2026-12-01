import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, appendFile, copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { availableParallelism, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { apps } from './replay.mjs';
import { poll } from './audit.mjs';
import { origin, tasks as tunedTasks, data } from './tasks.mjs';
import { swapReady } from '../../src/timing.mjs';
import { writeSummary } from './heldout-h12/write-origin.mjs';
import { agentClaim, episodeResult } from '../reliability/outcome.mjs';
import { scoreWeb } from '../reliability/web-score.mjs';

const { values } = parseArgs({ options: {
  directory: { type: 'string' }, chromium: { type: 'string' }, jobs: { type: 'string', default: String(Math.min(6, availableParallelism())) },
  task: { type: 'string' }, repeat: { type: 'string' }, tool: { type: 'string' }, phase: { type: 'string', default: 'all' },
  'retry-infrastructure': { type: 'boolean' }, reps: { type: 'string', default: '3' }, claude: { type: 'string', default: 'claude' },
  heldout: { type: 'boolean' }, 'heldout-set': { type: 'string' },
  learn: { type: 'boolean' }, repair: { type: 'string' }, 'repair-failure': { type: 'string' },
} });
if (!values.directory || !values.chromium) throw Error('Pass --directory and --chromium with absolute paths.');
const suite = values['heldout-set'] ?? (values.heldout ? 'heldout' : undefined);
if (suite && !['heldout', 'heldout-h10b', 'heldout-h12'].includes(suite)) throw Error('Unknown held-out task set.');
const h12 = suite === 'heldout-h12' ? await import('./heldout-h12/tasks.mjs') : undefined;
if (values.learn && (!h12 || values.tool !== 'hopper' || values.phase !== 'cold')) throw Error('Learning requires the H12 cold Hopper runner.');
if (values.repair && (!values.learn || !values.task || values.reps !== '1')) {
  throw Error('Repair requires a single H12 learning trial and a previous learned receipt.');
}
if (values['repair-failure'] && !values.repair) throw Error('Pass the previous learned receipt alongside its failure.');
const repairReceipt = values.repair && JSON.parse(await readFile(values.repair, 'utf8'));
const previousPlan = repairReceipt && (repairReceipt.plan ?? h12.parsePlan(repairReceipt.answer));
if (repairReceipt && (repairReceipt.task !== values.task || typeof previousPlan?.code !== 'string' || !previousPlan.code.trim())) {
  throw Error('No usable previous learned plan for this task.');
}
const { check } = await import(suite ? './heldout-check.mjs' : './check.mjs');
const tasks = suite ? (await import('./' + suite + '/tasks.mjs')).tasks : tunedTasks;
const directory = resolve(values.directory);
const replay = join(directory, 'replay');
const captured = h12 && JSON.parse(await readFile(join(replay, 'manifest.json'), 'utf8')).status;
const source = new URL('./', import.meta.url);
const local = name => fileURLToPath(new URL(name, source));
const tools = ['hopper', 'playwriter', 'playwright'];
const repetitions = Number(values.reps);
const concurrency = Number(values.jobs);
const repeat = values.repeat && Number(values.repeat);
const startupTimeoutMs = 360_000;
if (!Number.isInteger(repetitions) || repetitions < 1 || !Number.isInteger(concurrency) || concurrency < 1 ||
    (values.task && !tasks.some(task => task.id === values.task)) || (values.tool && !tools.includes(values.tool)) ||
    (values.repeat && (!Number.isInteger(repeat) || repeat < 1 || repeat > repetitions)) ||
    !['cold', 'warm', 'all'].includes(values.phase)) throw Error('Invalid benchmark selection.');
const system = `You are running a dry browser benchmark. Use only the connected MCP tools and interact with the given page as a user would. Navigate from the starting page, observe the result of interactions, and use the tool's native capabilities. ` +
  (values.learn ? 'Use hopper_see and the guarded field actions in hopper_code to build the plan. Use hopper_act for the file attachment and read back its proof. ' :
    'For forms, use the tool\'s native goal-driven dry form completion when available. Otherwise use its field actions. ') +
  `Browser scripting may inspect visible document content and operate normal UI controls. Do not read page source scripts, fixture code, application internals, filesystem contents, or benchmark state. Use the provided synthetic file only when a task calls for it. Do not submit, publish, send, purchase, or attempt any external write. Local field edits, drawing edits, an explicitly requested read-only search and navigation are allowed. Do not guess values that you cannot verify. Return only a JSON object for questions with specified answer keys, or a short status for editing tasks.`;
const model = 'claude-opus-5-5';
const phases = (values.phase === 'all' ? ['cold', 'warm'] : [values.phase]);
const present = path => access(path).then(() => true, () => false);
const loadJson = async path => JSON.parse(await readFile(path, 'utf8'));
const rowDir = ({ task, tool, phase, repeat }) => join(directory, values.learn ? 'learn' : phase, task.id, tool, String(repeat));

function prompt(task, files) {
  const url = new URL(task.path, apps[task.app]?.mirror ?? origin).href;
  let text = `Start at ${url}\n${task.directions}`;
  if (task.fields) {
    const fields = suite ? task.fields : Object.fromEntries(Object.entries(task.fields)
      .map(([key, value]) => [key, Array.isArray(value) ? value[0] : value]));
    text += '\nUse this fake data (field keys and values): ' + JSON.stringify(fields) +
      '\nFor form tools use the plain values shown. Stop before the final Submit control.';
    if (!suite && task.id === 'resume') text += '\nThe local synthetic PDF is at ' + join(files, data.resume);
    if (h12 && task.file) text += '\nAttach the local synthetic file at ' + join(files, task.file) + '. Hopper takes its filename.';
  }
  const keys = task.keys ?? (task.expected && Object.keys(task.expected));
  if (keys) text += '\nReturn only JSON with these keys: ' + keys.join(', ') + '.';
  if (task.id === 'hockey') text += '\nUse strings for team, year and wins, with surrounding whitespace removed.';
  if (values.learn) text += '\n\nLearn a reusable guarded Hopper script by observing and attempting the task through Hopper. ' +
    'Your final reply replaces the normal answer with JSON containing code, uploadLabel, and answer. ' +
    'code is an async Hopper code body. The benchmark declares data with the sample values for each hopper_code call. It declares the next trial\'s values during replay. ' +
    'Use data directly and leave its declaration to the benchmark. ' +
    'Use variables instead of the sample values. On the catalog task data has keys category and subcategory. On hockey data has key query. On Gutenberg data has keys author, title, and language. On forms it is keyed by the supplied field names. ' +
    'The script must return the extraction object for a search. Read the page before writing the script and run the exact plan with sample data on a fresh session. ' +
    'Use page.act with op choose for autocomplete controls and the requested value. Verify the chosen value, since typing alone leaves the picker unselected. ' +
    'Use page.locator, getByRole, getByLabel, inputValue and innerText. getByLabel matches exact labels. Choose native select options with selectOption({label: value}). ' +
    'For a form with a file, attach it after code with hopper_act actions [{op:"upload",label:"the file input label",value:"the provided filename"}]. ' +
    'Save that same file input label as uploadLabel. Use the file input label rather than the attachment button or a fresh session reference. ' +
    'Set answer to the extraction object you actually proved, or null for forms.';
  if (values.learn && task.id === 'greenhouse') text += '\nGreenhouse exposes both dropdowns and text proxies in Hopper. Use page.act with op choose and the full visible dropdown label. Use the form question for the label and the supplied data key for the value. ' +
    'Pass data.Country and data["Location (City)"] to their pickers. Hopper reads the selected items, including the archived city suggestion. ' +
    'The view names each file input after its group. Save the exact visible label of the resume file input and prove that input with hopper_act. ' +
    'If a field cannot be verified, keep proving the other fields and return the best plan with the incomplete result.';
  if (values.learn && task.id === 'hockey') text += '\nHopper can follow a visible read-only GET search with op follow and the search value. ' +
    'Use the visible filtered pagination link after the search.';
  if (previousPlan) text += '\nThe saved plan failed after the page changed. Inspect the changed page, repair the plan, and prove the result. ' +
    'Here is the previous plan: ' + JSON.stringify(previousPlan);
  if (values['repair-failure']) text += '\nThe last replay of this plan failed with: ' + values['repair-failure'] +
    '\nRun the exact repaired code with the sample data through hopper_code and check its result before returning it.';
  return text;
}
function rows(path) {
  return readFile(path, 'utf8').catch(() => '').then(text => text.split('\n').filter(Boolean).flatMap(line => {
    try { return [JSON.parse(line)]; } catch { return []; }
  }));
}
function savedPlans(path) {
  try {
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      return Object.fromEntries(['plans', 'section_bindings', 'extraction_mappings', 'navigation_goals'].map(table => [table, db.prepare('SELECT COUNT(*) AS count FROM ' + table).get().count]));
    } finally { db.close(); }
  } catch { return null; }
}
async function trial(row) {
  const { task, tool, phase, repeat } = row;
  const path = rowDir(row);
  const resultPath = join(path, 'result.json');
  if (await present(resultPath)) {
    const previous = await loadJson(resultPath);
    if (!values['retry-infrastructure'] || previous.status !== 'infrastructure') return;
    await rename(path, path + '-infra-' + Date.now());
  }
  await mkdir(path, { recursive: true });
  await writeFile(join(path, 'audit.jsonl'), '');
  if (!suite) await copyFile(local('../../fixtures/anorha-test.pdf'), join(path, data.resume));
  if (h12 && task.file) await copyFile(local('../../fixtures/' + task.file), join(path, task.file));
  let warmSeed;
  if (phase === 'warm') {
    for (const n of [repeat, ...Array.from({ length: repetitions }, (_, i) => i + 1).filter(n => n !== repeat)]) {
      const cold = rowDir({ ...row, phase: 'cold', repeat: n });
      const dbPath = join(cold, 'hopper', 'runs.sqlite');
      if (!await present(join(cold, 'result.json'))) continue;
      const counts = savedPlans(dbPath);
      if (!counts || Object.values(counts).every(count => !count)) continue;
      const cachedState = join(path, 'hopper', 'runs.sqlite');
      await mkdir(join(path, 'hopper'), { recursive: true });
      const db = new DatabaseSync(dbPath, { readOnly: true });
      try { db.prepare('VACUUM INTO ?').run(cachedState); } finally { db.close(); }
      const seed = new DatabaseSync(cachedState);
      try {
        seed.exec('DELETE FROM steps; DELETE FROM commit_approvals; DELETE FROM runs;');
      } finally { seed.close(); }
      warmSeed = { repeat: n, ...counts };
      break;
    }
  }
  const socketDir = await mkdtemp(join(tmpdir(), 'h4-mcp-'));
  const socket = join(socketDir, 'mcp.sock');
  await swapReady();
  await rm(join(path, 'worker-ready'), { force: true });
  await rm(join(path, 'worker-done'), { force: true });
  await rm(join(path, 'mcp-ready'), { force: true });
  const worker = spawn('unshare', ['-Urnp', '--mount-proc', '--fork', '--kill-child',
    local('isolated.sh'), local('worker.mjs'), tool, task.id, path, directory, replay, resolve(values.chromium), socket,
    ...(suite ? [suite] : []), ...(values.learn ? ['learn'] : [])],
    { stdio: ['ignore', 'ignore', 'pipe'], env: { PATH: process.env.PATH, LANG: 'C.UTF-8', DO_NOT_TRACK: '1' } });
  const closed = new Promise(resolve => worker.once('close', resolve));
  let workerErrors = '';
  worker.stderr.on('data', chunk => { if (workerErrors.length < 32_768) workerErrors += chunk; });
  try {
    await Promise.race([
      poll(() => present(join(path, 'worker-ready')), startupTimeoutMs),
      closed.then(code => { throw Error('Worker exited before initialization: ' + code); }),
    ]);
    await runAgent(socket);
  } catch (error) {
    const reason = workerErrors.match(/^Error: (.*)$/m)?.[1] ?? error.message;
    const result = { task: task.id, category: task.category, tool, phase, repeat, status: 'infrastructure', reason,
      ...episodeResult({ score: null, reason }) };
    await recordResult(result);
    console.log(phase, task.id, tool, repeat, result.status, result.reason);
  } finally {
    if (worker.exitCode === null) worker.kill('SIGKILL');
    await closed;
    if (workerErrors) await writeFile(join(path, 'worker.stderr'), workerErrors);
    await rm(socketDir, { recursive: true, force: true });
    if (h12) {
      const { readdir } = await import('node:fs/promises');
      for (const entry of await readdir(path)) {
        if (entry === 'cache' || entry.startsWith('chromium-profile-')) await rm(join(path, entry), { recursive: true, force: true });
      }
    }
  }

  async function recordResult(result) {
    const pendingPath = join(path, 'result.pending.json');
    await writeFile(pendingPath, JSON.stringify(result, null, 2) + '\n');
    await rename(pendingPath, resultPath);
    await appendFile(join(directory, 'progress.jsonl'), JSON.stringify(result) + '\n');
  }

  async function runAgent(socket) {
    const mcp = { mcpServers: { bench: { command: process.execPath, args: [local('stdio.mjs'), socket] } } };
    const config = join(path, 'mcp.json');
    await writeFile(config, JSON.stringify(mcp));
    const args = ['-p', '--model', model, '--output-format', 'stream-json', '--verbose', '--strict-mcp-config', '--mcp-config', config,
      '--tools', '', '--allowedTools', 'mcp__bench__*', '--setting-sources', '', '--no-session-persistence',
      '--effort', 'low', '--max-turns', '12', '--system-prompt', system, '--', prompt(task, path)];
    const env = { ...process.env, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', CLAUDE_CODE_DISABLE_1M_CONTEXT: '1' };
    delete env.CLAUDECODE;
    const start = performance.now();
    const child = spawn(values.claude, args, { env, cwd: path, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const stop = () => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} };
    const timer = setTimeout(stop, 150_000);
    let receipts = '';
    let stderr = '';
    child.stdout.on('data', chunk => { receipts += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    const code = await new Promise((resolve, reject) => { child.once('close', resolve); child.once('error', reject); })
      .finally(() => clearTimeout(timer));
    const wallMs = Math.round(performance.now() - start);
    let finishTimer;
    await Promise.race([closed, new Promise(resolve => { finishTimer = setTimeout(resolve, 5000); })]);
    clearTimeout(finishTimer);
    const events = await rows(join(path, 'audit.jsonl'));
    const output = receipts.split('\n').filter(Boolean).flatMap(line => {
      try { return [JSON.parse(line)]; } catch { return []; }
    });
    const final = output.findLast(event => event.type === 'result');
    const init = output.find(event => event.type === 'system' && event.subtype === 'init');
    const usage = final?.usage;
    const assistantCalls = output.flatMap(event => event.type === 'assistant' ? event.message.content.filter(block => block.type === 'tool_use') : []);
    const unique = [...new Map(assistantCalls.map(call => [call.id, call])).values()];
    const plan = values.learn ? h12.parsePlan(final?.result) : undefined;
    const answer = values.learn ? JSON.stringify(plan?.answer) : final?.result;
    const verification = h12 ? h12.checkTrial(task, events, answer) : check(task, events, answer ?? '');
    const dryPass = h12 && h12.dryBoundaryPass(verification, events);
    const namespace = events.find(event => event.type === 'namespace');
    const extension = events.find(event => event.type === 'extension-connected');
    const mcpConnected = init?.mcp_servers?.length === 1 && init.mcp_servers[0].status === 'connected' &&
      init.tools?.length && init.tools.every(name => name.startsWith('mcp__bench__'));
    const result = {
      task: task.id, category: task.category, tool, phase, repeat, model: init?.model, wallMs,
      status: !init || !final || !namespace || !mcpConnected || init.model !== model || final.api_error_status
        ? 'infrastructure' : final.is_error ? final.subtype : 'completed',
      exitCode: code, turns: final?.num_turns ?? null,
      inputTokens: usage ? usage.input_tokens + usage.cache_creation_input_tokens + usage.cache_read_input_tokens : null,
      outputTokens: usage?.output_tokens ?? null,
      ...(h12 && { modelCalls: usage?.iterations?.length || final?.num_turns || null,
        listCostUsd: final?.modelUsage?.[model]?.costBasis === 'list' ? final.modelUsage[model].costUSD : null,
        ...(plan && { plan }), dryBoundaryPass: dryPass, writes: writeSummary(task.id, verification.attempts, dryPass),
        locationLookups: events.filter(event => event.type === 'replay-lookup'),
        replayMisses: events.filter(event => event.type === 'replay-miss')
          .map(({ method, url, reason }) => ({ method, url, reason })) }),
      toolCalls: unique.length, deliveredCalls: events.filter(event => event.type === 'tool-call').length,
      toolErrors: events.filter(event => event.type === 'tool-result' && event.error).length,
      mcp: init?.mcp_servers, tools: init?.tools, warmSeed, namespace, extension, ...verification,
      answer: final?.result ?? null,
      ...(final?.permission_denials?.length && { deniedTools: final.permission_denials.map(item => item.tool_name) }),
    };
    const scored = scoreWeb({ row: { task: task.id, trial: task, formSuite: Boolean(h12) }, events }, answer);
    if (!h12) {
      result.strictSuccess = result.success;
      result.success = scored.score === 1;
      result.reason = scored.evaluation.reason;
    }
    const capped = result.status === 'error_max_turns';
    const claim = capped ? { status: 'budget', reason: 'Model turn limit reached.' } :
      result.status === 'completed' ? agentClaim(answer) : null;
    Object.assign(result, episodeResult({
      claim,
      score: claim ? scored.score : null,
      reason: claim ? scored.evaluation.taskReason ?? scored.evaluation.reason : result.status,
      writesReleased: scored.evaluation.writesReleased,
      attempted: scored.evaluation.attempts.length,
    }));
    if (tool === 'hopper') {
      const dbPath = join(path, 'hopper', 'runs.sqlite');
      result.reportedCache = events.filter(event => event.cache).map(event => event.cache);
      result.savedPlans = savedPlans(dbPath);
      if (result.savedPlans) {
        const db = new DatabaseSync(dbPath, { readOnly: true });
        try {
          result.cacheHits = db.prepare('SELECT trace FROM runs').all().flatMap(row => {
            const { cache } = JSON.parse(row.trace);
            return [cache].flat().filter(Boolean).map(hit => ({ whole: Boolean(hit.whole), sections: hit.sections?.length ?? 0 }));
          });
        } finally { db.close(); }
      }
    }
    if (stderr) await writeFile(join(path, 'claude.stderr'), stderr);
    await writeFile(join(path, 'claude.jsonl'), receipts);
    await recordResult(result);
    console.log(phase, task.id, tool, repeat, result.status, result.success ? 'PASS' : result.reason, wallMs);
    await delay(150);
  }
}

const git = args => execFileSync('git', args, { encoding: 'utf8' }).trim();
const sha256 = value => createHash('sha256').update(value).digest('hex');
const frozenFiles = suite && ['bench/agents/' + suite + '/tasks.mjs', 'bench/agents/' + suite + '/fixtures.mjs',
  ...(h12 ? ['bench/agents/heldout-h12/sites.json', 'bench/agents/heldout-h12/data.mjs'] : [])];
const freeze = suite && git(['log', '-1', '--format=%H', '--', ...frozenFiles]);
if (suite && (!freeze || git(['diff', '--name-only', freeze, '--', ...frozenFiles]))) {
  throw Error('Commit the held-out tasks and fixtures before running the benchmark.');
}
const metadata = {
  base: git(['rev-parse', 'HEAD']), model, claude: execFileSync(values.claude, ['--version'], { encoding: 'utf8' }).trim(),
  chromium: execFileSync(resolve(values.chromium), ['--version'], { encoding: 'utf8' }).trim(),
  ...(values.learn ? { learningSystemPromptSha256: sha256(system) } : { systemPromptSha256: sha256(system) }),
  tasksSha256: sha256(await readFile(local(suite ? suite + '/tasks.mjs' : 'tasks.mjs'))),
  checkSha256: sha256(await readFile(local(suite ? 'heldout-check.mjs' : 'check.mjs'))),
  ...(freeze && {
    freeze,
    fixturesSha256: sha256(await readFile(local(suite + '/fixtures.mjs'))),
    replayManifestSha256: sha256(await readFile(join(replay, 'manifest.json'))),
  }),
};
const metadataPath = join(directory, values.learn ? 'metadata-learn.json' : 'metadata.json');
if (!await present(metadataPath)) await writeFile(metadataPath, JSON.stringify(metadata, null, 2) + '\n');
else if (suite && JSON.stringify(await loadJson(metadataPath)) !== JSON.stringify(metadata)) {
  throw Error('The held-out run metadata changed. Use a fresh directory for a new run.');
}
for (const phase of phases) {
  const selected = tasks.filter(task => (!values.task || task.id === values.task) &&
    (!h12 || ['captured', 'prior-capture'].includes(captured[task.id]?.status)))
    .map(task => h12 ? h12.capturedTask(task, captured[task.id]) : task);
  const queue = [];
  for (let repeat = 1; repeat <= repetitions; repeat++) {
    if (values.repeat && repeat !== Number(values.repeat)) continue;
    for (const [index, task] of selected.entries()) {
      const order = phase === 'warm' ? ['hopper'] : [...tools.slice(index % 3), ...tools.slice(0, index % 3)];
      for (const tool of order) if (!values.tool || tool === values.tool) queue.push({
        task: h12 ? h12.trialTask(task, values.learn ? 0 : repeat) : task, tool, phase, repeat,
      });
    }
  }
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (queue.length) await trial(queue.shift());
  }));
}
