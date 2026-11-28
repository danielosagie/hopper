import { readFile, writeFile } from 'node:fs/promises';

const read = async path => JSON.parse(await readFile(path, 'utf8'));
const corpus = await read('fixtures/corpus.json');
const modes = ['local', 'opus', 'cache'];
const receipts = new Map();
for (const entry of corpus) {
  const runs = {};
  for (const mode of modes) {
    const path = `research/evidence/runs/${entry.id}/${mode}.json`;
    try { runs[mode] = { ...await read(path), path }; }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  receipts.set(entry.id, runs);
}
const all = [...receipts.values()].flatMap(row => Object.values(row));
const excluded = run => run.entry === 'greenhouse-stripe' && new URL(run.navigation?.url ?? 'https://invalid').hostname === 'stripe.com';
const usable = run => run && !run.gate && !run.error && !excluded(run) && run.result?.asked > 0;
const baseline = runs => [runs.local, runs.opus].find(usable) ?? runs.local ?? runs.opus ?? runs.cache;

function stats(numbers) {
  const ordered = numbers.filter(Number.isFinite).sort((a, b) => a - b);
  const n = ordered.length;
  if (!n) return { n };
  return { n, median: +(n % 2 ? ordered[(n - 1) / 2] : (ordered[n / 2 - 1] + ordered[n / 2]) / 2).toFixed(2),
    p90: ordered[Math.ceil(n * 0.9) - 1] };
}

function writes(run) {
  const successful = run.steps.filter(step => step.ok && ['fill', 'choose', 'check', 'upload'].includes(step.action?.a));
  const targets = Map.groupBy(successful, step => step.action.id);
  const proved = new Set();
  for (const field of run.fields ?? []) {
    if (!field.match) continue;
    const reference = run.coverage?.find(candidate => candidate.key === field.key && candidate.label === field.label);
    const candidates = successful.filter(step => step.action.key === field.key &&
      (!reference?.ids.length || reference.ids.includes(step.action.id)));
    if (reference?.ids.length || (run.fields.filter(candidate => candidate.key === field.key).length === 1 &&
      new Set(candidates.map(step => step.action.id)).size === 1)) {
      for (const step of candidates) proved.add(step.action.id);
    }
  }
  return { wrote: targets.size, proved: proved.size };
}

const grouped = (items, key) => Object.groupBy(items, key);
const count = items => Object.fromEntries(Object.entries(items).map(([key, rows]) => [key, rows.length]));
const summaries = {};
for (const mode of modes) {
  const visited = all.filter(run => run.mode === mode);
  const attempts = visited.filter(run => usable(run) && (mode !== 'cache' || run.cache?.hit));
  const complete = attempts.filter(run => run.result.complete);
  const supplied = attempts.filter(run => run.result.suppliedComplete);
  const allFields = attempts.flatMap(run => run.fields);
  const latency = rows => ({
    navigation: stats(rows.map(run => run.timing.pageLoad?.ms)),
    readyWall: stats(rows.map(run => run.timing.wallAfterReady?.ms)),
    navigationToProven: stats(rows.map(run => run.timing.total?.ms)),
    readyToProven: stats(rows.map(run => run.timing.pageToProven?.ms)),
    observeInfer: stats(rows.map(run => run.timing.observeInfer?.ms)),
    model: stats(rows.map(run => run.timing.modelMs)),
    fill: stats(rows.map(run => run.timing.fill?.ms)),
    proof: stats(rows.map(run => run.proveTimings?.reduce((sum, row) => sum + row.ms, 0))),
    round: stats(rows.flatMap(run => run.rounds.map(round => round.timing.ms))),
    roundCount: stats(rows.map(run => run.rounds.length)),
  });
  summaries[mode] = { visits: visited.length, attempted: attempts.length, fullyProven: complete.length, suppliedProven: supplied.length,
    visitsByGate: count(grouped(visited.filter(run => run.gate), run => run.gate)),
    cache: { hit: visited.filter(run => run.cache?.hit).length, miss: visited.filter(run => run.cache && !run.cache.hit).length,
      crossCompany: visited.filter(run => run.cache?.crossCompany).length },
    completeUnder10s: complete.filter(run => run.timing.pageToProven?.ms <= 10000).length,
    completeFromNavigationUnder10s: complete.filter(run => run.timing.total?.ms <= 10000).length,
    suppliedUnder10s: supplied.filter(run => run.timing.pageToProven?.ms <= 10000).length,
    latency: { attempts: latency(attempts), complete: latency(complete), supplied: latency(supplied) },
    fields: Object.fromEntries(Object.entries(grouped(allFields, field => field.kind)).map(([kind, rows]) => [kind, {
      targets: rows.length, asked: rows.filter(field => field.asked !== undefined).length,
      proven: rows.filter(field => field.match).length,
      failures: count(grouped(rows.filter(field => !field.match), field => field.reason ?? 'unknown')),
    }])),
  };
}
const baselineRows = [...receipts.values()].map(baseline).filter(usable);
const fields = baselineRows.flatMap(run => run.coverage ?? []);
const uniqueGates = [...receipts.values()].map(runs => [runs.local, runs.opus, runs.cache].find(run =>
  run?.gate === 'captcha' || run?.gate === 'account gate')).filter(Boolean);
const summary = {
  modelRunsWithResponse: all.filter(run => run.mode !== 'cache' && run.rounds.some(round => round.model)).length,
  corpus: count(grouped(corpus, row => row.family)),
  visits: all.length,
  loadsByEntry: count(grouped(all, run => run.entry)),
  gateEntries: count(grouped(uniqueGates, run => run.gate)),
  committedControlsClicked: all.reduce((sum, run) => sum + run.safety.commitClicks, 0),
  submitEndpointRequests: all.reduce((sum, run) => sum + run.safety.submitEndpointRequests, 0),
  writesReleased: all.reduce((sum, run) => sum + run.safety.writesReleased, 0),
  frozenRequestsReleased: all.reduce((sum, run) => sum + run.safety.frozenRequestsReleased, 0),
  blockedSubmitEvents: all.reduce((sum, run) => sum + run.safety.formSubmitEvents, 0),
  safetyVerified: all.filter(run => run.safety.verified).length,
  observeInfer: stats(all.filter(run => !excluded(run)).map(run => run.timing.observeInfer?.ms)),
  learnUnder2s: all.filter(run => !excluded(run) && run.timing.observeInfer?.ms <= 2000).length,
  tokens: {
    forms: baselineRows.length,
    view: stats(baselineRows.map(run => run.tokens?.view)),
    html: stats(baselineRows.map(run => run.tokens?.html)),
    aria: stats(baselineRows.map(run => run.tokens?.aria ?? undefined)),
    htmlToView: stats(baselineRows.map(run => run.tokens?.view && +(run.tokens.html / run.tokens.view).toFixed(2))),
    ariaToView: stats(baselineRows.map(run => run.tokens?.view && run.tokens?.aria &&
      +(run.tokens.aria / run.tokens.view).toFixed(2)).filter(x => x != null)),
  },
  writesByVisit: Object.fromEntries(all.filter(usable).map(run => [run.path, writes(run)])),
  coverage: {
    targets: fields.length, present: fields.filter(field => field.present).length, caught: fields.filter(field => field.ids.length).length,
    noRole: fields.filter(field => field.noRole).length, noName: fields.filter(field => field.noName).length,
    caughtNoRole: fields.filter(field => field.ids.length && field.noRole).length,
    caughtNoName: fields.filter(field => field.ids.length && field.noName).length,
  },
  results: summaries,
};
await writeFile('research/evidence/summary.json', JSON.stringify(summary, null, 2) + '\n');
if (!process.argv.includes('--tables')) {
  console.log(JSON.stringify(summary, null, 2));
  process.exit(0);
}
const seconds = ms => Number.isFinite(ms) ? (ms / 1000).toFixed(2) : 'n/a';
const receiptLink = run => `[receipt](fc/${run.path})`;
const escape = text => String(text).replaceAll('|', '\\|');
const describe = run => {
  if (!run) return 'Skipped';
  if (excluded(run)) return 'Redirected outside form. ' + receiptLink(run);
  if (run.error || run.gate) return escape(run.gate ?? 'Driver error') + '. ' + receiptLink(run);
  if (run.mode === 'cache' && !run.cache?.hit) return 'Miss. ' + receiptLink(run);
  const { proven, asked, complete, targets } = run.result;
  const { pageToProven, modelMs, fill, observeInfer } = run.timing;
  const counts = `${proven}/${asked} of ${targets}${complete ? ' full' : ''}`;
  const written = writes(run);
  return `${counts} · ${written.proved}/${written.wrote} writes · ${seconds(observeInfer?.ms)} / ${seconds(modelMs)} / ${seconds(fill?.ms)} / ${seconds(pageToProven?.ms)} s · ${run.rounds.length}r. ${receiptLink(run)}`;
};
console.log('| Form | Company | Posting or fixture |\n| --- | --- | --- |');
for (const entry of corpus) console.log(`| ${entry.family} | ${entry.company} | [${escape(entry.title)}](${entry.fixture ? 'fc/fixtures/' + entry.fixture : entry.url}) |`);
console.log('\n| Form | Coverage present | View / HTML / AX tokens | Qwen | Opus | Cache |\n| --- | ---: | ---: | --- | --- | --- |');
for (const entry of corpus) {
  const runs = receipts.get(entry.id);
  const active = baseline(runs);
  const coverage = active?.coverage;
  const tokens = active?.tokens;
  const descriptor = coverage ? `${coverage.filter(f => f.present && f.ids.length).length}/${coverage.filter(f => f.present).length}` +
    ` · ${coverage.filter(f => f.noRole).length}/${coverage.filter(f => f.noName).length}` : 'n/a';
  console.log(`| ${entry.company} | ${descriptor} | ${tokens ? [tokens.view, tokens.html, tokens.aria ?? 'n/a'].join(' / ') : 'n/a'} | ${modes.map(mode => describe(runs[mode])).join(' | ')} |`);
}
