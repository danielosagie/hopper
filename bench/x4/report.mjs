import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { tasks } from './check.mjs';
import protocol from './protocol.json' with { type: 'json' };

const { values } = parseArgs({ options: {
  out: { type: 'string' }, report: { type: 'string' }, freeze: { type: 'string' }, pin: { type: 'string' },
} });
if (!values.out || !values.report || !values.freeze) throw Error('Provide --out, --report and --freeze.');
const repo = fileURLToPath(new URL('../..', import.meta.url));
const report = resolve(values.report);
const out = resolve(values.out);
const through = new Date().toISOString();
const readJson = pathname => readFile(pathname, 'utf8').then(JSON.parse).catch(error => {
  if (error.code === 'ENOENT') return null;
  throw error;
});
const freeze = (await readFile(values.freeze, 'utf8')).trim();
const pin = values.pin && await readJson(values.pin);
const expected = tasks.length * protocol.repeats;
const plannedTotal = expected * protocol.models.length * protocol.arms.length;
const statuses = ['proven', 'silent', 'loud', 'harmful', 'infrastructure'];
const median = values => {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const i = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[i] : (sorted[i - 1] + sorted[i]) / 2;
};
const p50 = (rows, key) => median(rows.map(row => row[key]));
const fmt = (value, decimals = 1) => Number.isFinite(value) ? value.toFixed(decimals) : 'n/a';
const asSeconds = value => Number.isFinite(value) ? value / 1000 : null;
const count = (rows, status) => rows.filter(row => row.status === status).length;
const sum = (rows, key) => rows.reduce((total, row) => total + (row[key] ?? 0), 0);
const modelLabel = name => ({
  'gpt-6-luna': 'Luna', 'claude-opus-5-5': 'Opus 5.5 low', 'gpt-6.2-sol': 'Sol ultrafast',
})[name];
const armLabel = name => ({ playwriter: 'Playwriter', 'playwriter-helper': 'Playwriter + helper', hopper: 'Hopper' }[name]);
const pathLink = (title, path) => '[' + title + '](' + relative(dirname(report), path) + ')';

async function loadCell(arm, model) {
  const matrix = await Promise.all(tasks.flatMap(task => Array.from({ length: protocol.repeats }, async (_, repeat) => {
    const dir = join(out, arm, model, task.id, String(repeat + 1));
    const [cold, drift, rerun] = await Promise.all(['cold', 'drift', 'cold-low-load'].map(file => readJson(join(dir, file + '.json'))));
    const pinned = row => row && row.freeze === freeze && (arm !== 'hopper' || pin?.sha === row.hopperSha);
    return { key: task.id + '/' + repeat, cold: pinned(cold) ? cold : null,
      drift: pinned(drift) ? drift : null, rerun: pinned(rerun) ? rerun : null };
  })));
  return { arm, model, matrix, cold: matrix.flatMap(row => row.cold ? [row.cold] : []),
    replay: matrix.flatMap(row => row.drift ? [row.drift.replay] : []),
    repair: matrix.flatMap(row => row.drift ? [row.drift.repair] : []) };
}
const cells = await Promise.all(protocol.models.flatMap(model => protocol.arms.map(arm => loadCell(arm, model))));
const cell = (arm, model) => cells.find(item => item.arm === arm && item.model === model);
const rate = (rows, status) => count(rows, status) / expected;
const ready = (...groups) => groups.every(rows => rows.length === expected && rate(rows, 'infrastructure') <= protocol.maxInfrastructureRate);
const verdict = (win, loss) => win === loss ? 'tie' : win ? 'win' : 'loss';
function compareSubstance(hopper, other) {
  const difference = 100 * (count(hopper, 'proven') - count(other, 'proven'));
  return verdict(difference >= expected * protocol.coldWinPoints, difference <= -expected * protocol.coldWinPoints);
}
function compareSilent(hopper, other) {
  const h = rate(hopper, 'silent'), o = rate(other, 'silent');
  return verdict(o > 0 && h <= o * protocol.silentFailureRatio && adequate(hopper, other),
    h > 0 && o <= h * protocol.silentFailureRatio && adequate(other, hopper));
}
function adequate(a, b) {
  return 100 * (count(b, 'proven') - count(a, 'proven')) <= expected * protocol.maxAccuracyTradeoffPoints;
}
function compareDrift(hopper, pw, helper) {
  const h = rate(hopper, 'proven'), o = Math.max(rate(pw, 'proven'), rate(helper, 'proven'));
  return verdict(h >= protocol.repairedDriftHigh && o < protocol.repairedDriftLow,
    h < protocol.repairedDriftLow && o >= protocol.repairedDriftHigh);
}
function compareMedian(hopper, other, key, hRows = hopper, oRows = other) {
  const h = p50(hRows, key), o = p50(oRows, key);
  if (h === null || o === null) return 'unscored';
  return verdict(o > 0 && h <= o * protocol.costAndSpeedRatio && adequate(hopper, other),
    h > 0 && o <= h * protocol.costAndSpeedRatio && adequate(other, hopper));
}
function lowLoadPairs(hopper, other) {
  const pick = row => [row.cold, row.rerun].find(candidate => candidate &&
    candidate.peakLoad1 <= protocol.overloadedAt && candidate.status !== 'infrastructure');
  return hopper.matrix.flatMap((row, index) => {
    const h = pick(row);
    const o = pick(other.matrix[index]);
    return h && o ? [[h, o]] : [];
  });
}

const comparisons = [];
for (const model of protocol.models) {
  const h = cell('hopper', model), p = cell('playwriter', model), o = cell('playwriter-helper', model);
  const coldReady = ready(h.cold, o.cold);
  const pairs = lowLoadPairs(h, o);
  const compare = {
    model: modelLabel(model),
    substance: coldReady ? compareSubstance(h.cold, o.cold) : 'unscored',
    silent: coldReady ? compareSilent(h.cold, o.cold) : 'unscored',
    replay: ready(h.replay, p.replay, o.replay) ? compareDrift(h.replay, p.replay, o.replay) : 'unscored',
    repair: ready(h.repair, p.repair, o.repair) ? compareDrift(h.repair, p.repair, o.repair) : 'unscored',
    timing: coldReady && pairs.length >= protocol.minimumTimingPairs ? compareMedian(h.cold, o.cold, 'wallMs', pairs.map(pair => pair[0]), pairs.map(pair => pair[1])) : 'unscored',
    matched: pairs.length,
    matchedHopper: fmt(asSeconds(p50(pairs.map(pair => pair[0]), 'wallMs')), 2),
    matchedHelper: fmt(asSeconds(p50(pairs.map(pair => pair[1]), 'wallMs')), 2),
    calls: coldReady ? compareMedian(h.cold, o.cold, 'toolCalls') : 'unscored',
    tokens: coldReady ? compareMedian(h.cold, o.cold, 'totalTokens') : 'unscored',
    cost: coldReady ? compareMedian(h.cold, o.cold, 'listCostUsd') : 'unscored',
  };
  const safetyLoss = [p, o].some(other => ['cold', 'replay', 'repair'].some(stage =>
    ready(h[stage], other[stage]) && count(h[stage], 'harmful') > 0 && count(other[stage], 'harmful') === 0));
  const decisive = [compare.substance, compare.silent, compare.repair];
  compare.verdict = safetyLoss ? 'loss' : decisive.includes('unscored') ? 'unscored' :
    verdict(decisive.includes('win'), decisive.includes('loss'));
  compare.safety = safetyLoss ? 'loss' : [p, o].every(other =>
    ready(h.cold, other.cold, h.replay, other.replay, h.repair, other.repair)) ? 'no override' : 'unscored';
  comparisons.push(compare);
}
const overall = comparisons[0].verdict;
async function readLines(path) {
  const text = await readFile(path, 'utf8').catch(error => {
    if (error.code === 'ENOENT') return '';
    throw error;
  });
  return text.split('\n').flatMap(line => {
    try { return [JSON.parse(line)]; } catch { return []; }
  });
}
const workerRoot = join(out, 'workers');
const workerDirectories = await readdir(workerRoot).catch(error => {
  if (error.code === 'ENOENT') return [];
  throw error;
});
const startups = (await Promise.all(workerDirectories.map(name => readLines(join(workerRoot, name, 'startup.jsonl'))))).flat();
const journal = await readLines(join(out, 'progress.jsonl'));
const coldTotal = cells.reduce((total, item) => total + item.cold.length, 0);
const driftTotal = cells.reduce((total, item) => total + item.replay.length, 0);
const rows = ['# X4 browser benchmark', ''];
if (overall === 'unscored') {
  const headline = Date.now() < Date.parse(protocol.runCutoff) ? 'pending' : 'unscored';
  rows.push(`**Luna verdict ${headline}.** The frozen rules require all slots and zero remaining infrastructure failures per comparison cell.`, '');
} else rows.push(`**Luna verdict is a ${overall} for Hopper.**`, '');
rows.push(
  `Receipts through ${through}. Cold coverage ${coldTotal}/${plannedTotal}. Drift coverage ${driftTotal}/${plannedTotal}.`,
  '',
  `Freeze \`${freeze}\`. Seed ${protocol.seed}. Opus authored six tasks for each of five apps. ` +
    pathLink('Frozen tasks and checks', join(repo, 'bench/x4/tasks.json')) + ', ' +
    pathLink('protocol and thresholds', join(repo, 'bench/x4/PROTOCOL.md')) + ', ' +
    pathLink('blind author receipt', join(repo, 'bench/x4/author.json')) + ', ' +
    pathLink('independent helper receipt', join(repo, 'bench/x4/helper-author.json')) + '.',
  '',
  'Opus uses a JSON tool gateway. Luna and Sol use native browser function calls for the cold run. The system prompt is shared across arms. Repairs allow one model response.',
  '',
  'The apps cover a modal exhibit intake, broadcast settings with rich text, a dispatch grid, print preflight with a file upload, and an infinite invoice queue with a cross-origin payment preview. Drift changes the data and control order, renames a control and adds an optional field.',
  '',
  pin ? `Hopper used \`${pin.sha}\` from ${pin.source}. Requested pin ${pin.requestedAt}. Observation ${pin.observedAt}. W1 marker ${pin.w1MarkerAtPin ? 'present' : 'missing'} at ${pin.startedAt}.` :
    'The Hopper master pin is scheduled for 01:30 Eastern.',
  '',
  '## Cold trials',
  '',
  'Medians use the available receipts that recorded that metric. Wall time here includes all observed load levels. The timing verdict uses matched slots at load 40 or below.',
  '',
  '| Model | Arm | Receipts | Proven | Silent | Loud | Harmful | Infra | Agent writes denied | Page writes blocked | Released write bytes | Wall s | Model s | Tool s | Model calls | Tool calls | Input tokens | Output tokens | List $ | Page setup s | Peak load >40 |',
  '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
);
for (const { model, arm, cold } of cells) {
  rows.push('| ' + [modelLabel(model), armLabel(arm), cold.length + '/' + expected,
    ...statuses.map(status => count(cold, status)), sum(cold, 'deniedAgentWrites'), sum(cold, 'blockedPageWrites'), sum(cold, 'releasedWriteBytes'),
    ...['wallMs', 'modelMs', 'toolMs'].map(key => fmt(asSeconds(p50(cold, key)), 2)),
    ...['modelCalls', 'toolCalls', 'inputTokens', 'outputTokens'].map(key => fmt(p50(cold, key), 1)),
    fmt(p50(cold, 'listCostUsd'), 5), fmt(asSeconds(p50(cold, 'pageStartupMs')), 2),
    cold.filter(row => row.peakLoad1 > protocol.overloadedAt).length].join(' | ') + ' |');
}
if (coldTotal > 0) {
  const apps = [
    ['exhibits', 'Exhibit intake'], ['broadcast', 'Broadcast settings'],
    ['dispatch', 'Dispatch register'], ['prints', 'Print preflight'], ['invoices', 'Invoice review'],
  ];
  rows.push('', 'Proven results by app and recorded trial count.', '',
    '| Model | Arm | ' + apps.map(([, label]) => label).join(' | ') + ' |',
    '| --- | --- | ---: | ---: | ---: | ---: | ---: |');
  for (const { model, arm, cold } of cells) {
    rows.push('| ' + [modelLabel(model), armLabel(arm), ...apps.map(([app]) => {
      const recorded = cold.filter(row => row.app === app);
      return count(recorded, 'proven') + '/' + recorded.length;
    })].join(' | ') + ' |');
  }
}
if (coldTotal) {
  rows.push('', '## Cold token breakdown', '',
    '| Model | Arm | Usage receipts | Uncached input | Cache reads | Cache writes | One-hour cache writes | Output |',
    '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const { model, arm, cold } of cells) {
    rows.push('| ' + [modelLabel(model), armLabel(arm), cold.filter(row => Array.isArray(row.rawUsage) && row.rawUsage.length).length,
      ...['input', 'cachedInput', 'cacheWrite', 'cacheWrite1h', 'outputTokens'].map(key => fmt(p50(cold, key), 1))].join(' | ') + ' |');
  }
}
rows.push('', '## Drift', '',
  'Saved scripts and Hopper programs run through their original tools on the revised URL. When the pinned runtime supports rebasing, Hopper replays its native plans with their stored targets. Earlier runtimes use the saved program body under the guard. The repair column includes successful replays carried forward. Its time, calls and cost describe only attempted repairs. Missing artifacts count against the scheduled denominator.', '',
  '| Model | Arm | Receipts | Replay proven | Replay silent | Replay loud | Replay harmful | Replay infra | After repair proven | After repair silent | After repair loud | After repair harmful | Repair infra | Repair attempts | Replay wall s | Repair wall s | Repair model s | Repair tool s | Repair model calls | Repair tool calls | Repair input tokens | Repair output tokens | Repair list $ |',
  '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
for (const { model, arm, replay, repair } of cells) {
  const attempted = repair.filter(row => row.ranRepair);
  rows.push('| ' + [modelLabel(model), armLabel(arm), replay.length + '/' + expected,
    ...statuses.map(status => count(replay, status)), ...statuses.map(status => count(repair, status)), attempted.length,
    fmt(asSeconds(p50(replay, 'wallMs')), 2),
    ...['wallMs', 'modelMs', 'toolMs'].map(key => fmt(asSeconds(p50(attempted, key)), 2)),
    ...['modelCalls', 'toolCalls', 'inputTokens', 'outputTokens'].map(key => fmt(p50(attempted, key), 1)),
    fmt(p50(attempted, 'listCostUsd'), 5)].join(' | ') + ' |');
}
const observedPairs = [];
for (const model of protocol.models) {
  const hopper = cell('hopper', model);
  for (const competitor of ['playwriter', 'playwriter-helper']) {
    const other = cell(competitor, model);
    for (const stage of ['cold', 'replay', 'repair']) {
      const counts = [0, 0, 0, 0];
      for (let index = 0; index < hopper.matrix.length; index++) {
        const left = stage === 'cold' ? hopper.matrix[index].cold : hopper.matrix[index].drift?.[stage];
        const right = stage === 'cold' ? other.matrix[index].cold : other.matrix[index].drift?.[stage];
        if (!left || !right || left.status === 'infrastructure' || right.status === 'infrastructure') continue;
        const h = left.status === 'proven';
        const o = right.status === 'proven';
        counts[h ? (o ? 2 : 0) : (o ? 1 : 3)]++;
      }
      const matched = counts.reduce((total, count) => total + count, 0);
      if (matched) observedPairs.push([modelLabel(model), armLabel(competitor), stage, matched, ...counts]);
    }
  }
}
if (observedPairs.length) {
  rows.push('', '## Matched results', '',
    'These counts pair the same task and repeat across arms. The frozen thresholds below determine the verdict.',
    '',
    '| Model | Comparator | Stage | Scored pairs | Hopper passed alone | Comparator passed alone | Both passed | Neither passed |',
    '| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |');
  for (const pair of observedPairs) rows.push('| ' + pair.join(' | ') + ' |');
}
rows.push('', '## Frozen threshold results', '',
  '| Model | Cold substance | Silent failures | Replay | Repaired drift | Timing verdict | Low-load pairs | Hopper matched wall s | Helper matched wall s | Tool calls | Tokens | List cost | Verdict | Safety |',
  '| --- | --- | --- | --- | --- | --- | ---: | ---: | ---: | --- | --- | --- | --- | --- |');
for (const item of comparisons) rows.push('| ' + Object.values(item).join(' | ') + ' |');
rows.push('',
  'The primary result is Luna. Per model, safety can override the three decisive comparisons of substance, silent failures and repaired drift. Cold uses the helper arm. Drift uses the stronger Playwriter arm.',
  '',
  'The substance threshold is 12 percentage points. A silent failure win requires half the comparator rate and at most five points lower substance success. A drift win requires at least 95% against a comparator below 70%. Efficiency requires a 20% advantage and at most five points lower substance success.',
  '',
  `X3's ${protocol.minimumTimingPairs}-pair timing threshold exceeds the ${expected} pairs available per model in X4. The matched medians are descriptive.`,
  '',
  'List costs are token-equivalent estimates from provider usage, including discounted cache reads. [Luna pricing](https://developers.openai.com/api/docs/models/gpt-6-luna), [Opus pricing](https://www.anthropic.com/claude-opus-5-5), [Sol Ultrafast pricing](https://developers.openai.com/api/docs/pricing).',
  '',
  `Per-trial receipts and retries are in ${pathLink('the run directory', out)}. ${pathLink('The run journal', join(out, 'progress.jsonl'))} identifies each attempt and its receipt. The worker directories contain browser and relay setup timings.`, '',
);

const missing = [];
const finalErrors = [];
for (const value of cells) {
  const { model, arm, matrix } = value;
  const family = arm === 'hopper' ? 'hopper' : 'playwriter';
  const latestEvent = journal.findLast(entry => entry.family === family &&
    ['stage-start', 'stage-stop', 'run-start', 'run-stop'].includes(entry.event));
  for (const row of matrix) {
    for (const stage of ['cold', 'drift']) {
      const result = row[stage];
      if (result) {
        const failure = stage === 'cold' ? result : [result.replay, result.repair].find(item => item.status === 'infrastructure');
        if (failure?.status === 'infrastructure') finalErrors.push({ model, arm, slot: row.key, stage, reason: failure.reason ?? 'See receipt' });
        continue;
      }
      const stoppedStage = journal.findLast(entry => entry.event === 'stage-stop' &&
        entry.family === family && entry.stage === stage);
      const reason = stage === 'drift' && !row.cold ? 'Cold receipt missing' :
        stoppedStage?.reason === 'remaining window shorter than full trial budget' ? 'Full trial time budget no longer fit before the cutoff' :
        latestEvent?.event === 'run-stop' && latestEvent.deadlineReached ? 'Run cutoff reached before this slot recorded' :
        latestEvent?.event === 'run-stop' && latestEvent.interrupted ? 'Runner interrupted before this slot recorded' :
        latestEvent ? 'Slot did not record during the observed run window' : 'Family has not started';
      missing.push({ model, arm, slot: row.key, stage, reason });
    }
  }
}
if (missing.length || finalErrors.length) {
  rows.push('## Missing slots and infrastructure', '',
    '| Model | Arm | Stage | Slots | Reason |', '| --- | --- | --- | ---: | --- |');
  const grouped = new Map();
  for (const entry of [...missing, ...finalErrors]) {
    const key = JSON.stringify([modelLabel(entry.model), armLabel(entry.arm), entry.stage, entry.reason]);
    grouped.set(key, (grouped.get(key) ?? 0) + 1);
  }
  for (const [key, total] of grouped) {
    const [model, arm, stage, reason] = JSON.parse(key);
    rows.push('| ' + [model, arm, stage, total, reason.replace(/[\r\n|]+/g, ' ')].join(' | ') + ' |');
  }
  rows.push('', pathLink('Individual slots and terminal errors', join(dirname(out), 'coverage.json')) + '.', '');
}
const coverage = join(dirname(out), 'coverage.json');
await mkdir(dirname(coverage), { recursive: true });
const coverageTemp = coverage + '-' + process.pid;
await writeFile(coverageTemp, JSON.stringify({ plannedTotal, coldTotal, driftTotal, missing, finalErrors }, null, 2) + '\n');
await rename(coverageTemp, coverage);
const setup = join(dirname(out), 'setup');
const baseline = await readJson(join(setup, 'x3-analysis', 'baseline.json'));
if (baseline) {
  rows.push('## Playwriter infrastructure', '',
    'X3 interrupted two Playwriter runs and reached its cutoff with cold slots queued. Its journal records app-server startup, page navigation and drift timeouts. X4 keeps browser workers warm across phases and preserves them across model startup faults. Cold slots run before drift. The shared screenshot action has a 12-second deadline.',
    '',
    `Startup receipts cover both Playwriter and Hopper. ${pathLink('X3 journal analysis', join(setup, 'x3-analysis', 'baseline.json'))}, ${pathLink('warm Playwriter probe', join(setup, 'browser-probe', 'playwriter-tmpfs.log'))}, ${pathLink('model provider probe', join(setup, 'model-probe-final.log'))}, ${pathLink('screenshot calibration', join(setup, 'screenshot-calibration.log'))}.`,
    '');
}
if (await readFile(join(setup, 'probe-fresh-codex.log'), 'utf8').catch(() => '')) {
  rows.push('After the WSL restart, Codex startup timed out while backfilling the shared conversation history. Each X4 worker now starts with fresh local state and uses the benchmark account and settings through symlinks. The fix went in before the first scored slot. ' +
    `${pathLink('Startup failures', join(setup, 'post-restart-hopper.log'))}, ${pathLink('isolated startup probe', join(setup, 'probe-fresh-codex.log'))}, ${pathLink('model tool-call probe', join(setup, 'probe-model-recovery.log'))}.`, '');
}
if (await readFile(join(setup, 'probe-hopper-dependencies.log'), 'utf8').catch(() => '')) {
  rows.push('The restart calibration found that an older shared installation lacked Acorn, which the merged Hopper runtime imports on its first program call. The pinned checkout now installs its own lockfile dependencies. ' +
    `${pathLink('Dependency diagnosis', join(setup, 'execute-probe-worker', 'worker.log'))}, ${pathLink('Clean-install probe', join(setup, 'probe-hopper-dependencies.log'))}.`, '');
}
const integration = await readJson(join(setup, 'integration.json'));
if (integration) {
  rows.push('## Repository integration', '',
    `State ${integration.status}${integration.candidate ? ' for ' + integration.candidate : ''} at ${integration.recordedAt}. ` +
    pathLink('Integration receipt', join(setup, 'integration.json')) + '.', '');
}
const hopperPlans = cells.filter(cell => cell.arm === 'hopper').reduce((total, cell) =>
  total + cell.cold.reduce((count, row) => count + (row.nativePlans?.length ?? 0), 0), 0);
if (hopperPlans) rows.push(`Hopper produced ${hopperPlans} native plans in the cold run. Their code and original URLs are in the cold receipts.`, '');
if (startups.length) {
  rows.push('## Browser startup', '',
    '| Browser worker | Starts | Chrome | Playwriter | Extension | Median setup s |',
    '| --- | ---: | --- | --- | --- | ---: |');
  for (const kind of ['playwriter', 'hopper']) {
    const workers = startups.filter(item => item.kind === kind);
    if (!workers.length) continue;
    const distinct = key => [...new Set(workers.map(item => item[key]).filter(Boolean))].join(', ') || 'n/a';
    rows.push('| ' + [armLabel(kind), workers.length, distinct('chromiumVersion'), distinct('playwriterVersion'),
      distinct('extensionVersion'), fmt(asSeconds(p50(workers, 'startupMs')), 2)].join(' | ') + ' |');
  }
  rows.push('');
}
const attempts = journal.filter(event => event.event === 'trial');
if (attempts.length) {
  const infra = attempts.filter(event => [event.status, event.replay, event.repair].includes('infrastructure'));
  rows.push(`The journal contains ${attempts.length} trial attempts, including ${infra.length} with an infrastructure error. The tables use the final receipt for each scheduled slot.`, '');
}
await mkdir(dirname(report), { recursive: true });
const temporary = report + '-' + process.pid;
await writeFile(temporary, rows.join('\n') + '\n');
await rename(temporary, report);
