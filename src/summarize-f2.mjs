import { hopperEnv } from './env.mjs';
import { readFile, writeFile } from 'node:fs/promises';
import { cityLocation, matches } from './prove.mjs';

const f4 = process.argv.includes('--f4');
const lane = f4 ? 'f4' : 'f2';
const dir = hopperEnv('HOPPER_EVIDENCE') ?? 'research/evidence/' + lane;
async function json(path) {
  return JSON.parse(await readFile(path, 'utf8'));
}
async function optional(path) {
  try { return await json(path); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}

const corpus = await json(`fixtures/corpus-${lane}.json`);
const profile = await json('fixtures/profile.json');
const items = await json('fixtures/items.json');
const poshmark = await json('fixtures/items-f2-poshmark.json');
const byEntry = new Map(corpus.map(entry => [entry.id, entry]));
const modes = ['local', 'cache', 'opus'];
const rows = await Promise.all(corpus.map(async entry => ({
  ...entry, runs: Object.fromEntries(await Promise.all(modes.map(async mode => {
    const path = `${dir}/runs/${entry.id}/${mode}.json`;
    const receipt = await optional(path);
    return [mode, receipt && { ...receipt, path }];
  }))),
})));
const runs = rows.flatMap(row => Object.values(row.runs).filter(Boolean));
const scored = run => Boolean(run?.result?.asked && !run.gate && !run.error);
const complete = run => run.result.suppliedComplete;
const grouped = (values, key) => Object.groupBy(values, key);
const count = (values, key) => Object.fromEntries(Object.entries(grouped(values, key)).map(([k, v]) => [k, v.length]));
const sum = (values, get) => values.reduce((total, value) => total + (get(value) ?? 0), 0);
const present = run => run?.coverage?.filter(field => field.present) ?? [];

function stats(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  const n = sorted.length;
  if (!n) return { n };
  return { n, median: +((sorted[Math.floor((n - 1) / 2)] + sorted[Math.floor(n / 2)]) / 2).toFixed(2),
    p90: sorted[Math.ceil(0.9 * n) - 1] };
}

const stage = (data, name) => stats(data.map(run => run.timing[name]?.ms));
function latency(data) {
  return {
    n: data.length,
    pageReady: stage(data, 'pageToProven'),
    navigation: stage(data, 'total'),
    pageLoad: stage(data, 'pageLoad'),
    observe: stage(data, 'observeInfer'),
    actionsAndProof: stage(data, 'actionAndProof'),
    proof: stage(data, 'proof'),
    model: stats(data.map(run => run.timing.modelMs)),
    call: stats(data.flatMap(run => run.rounds.map(round => round.timing.ms))),
    api: stats(data.flatMap(run => run.rounds.map(round => round.modelMs ?? round.serverTiming?.prompt_ms + round.serverTiming?.predicted_ms))),
    rounds: stats(data.map(run => run.rounds.length)),
    readyHostLoad1: stats(data.map(run => Number(run.timing.pageToProven?.start.loadavg.split(' ')[0]))),
    readyIoSomeAvg10: stats(data.map(run => run.timing.pageToProven?.start.ioAvg10.some)),
    under1s: data.filter(run => run.timing.pageToProven?.ms < 1000).length,
    under3s: data.filter(run => run.timing.pageToProven?.ms < 3000).length,
    under10s: data.filter(run => run.timing.pageToProven?.ms < 10000).length,
  };
}

function audit(run) {
  const entry = byEntry.get(run.entry);
  const item = (run.entry === 'offline-poshmark' ? poshmark : items)[run.mode === 'cache' ? 1 : 0];
  const data = entry.family === 'offline' ? { ...item, photo: 'anorha-test.png' } :
    entry.family === 'custom' ? run.entry === 'custom-select2' ? { state: run.mode === 'cache' ? 'New York' : 'California' } :
      { date: run.at.slice(0, 10) } : profile;
  return run.coverage.filter(field => Object.hasOwn(data, field.key)).map(field => {
    const proof = run.fields.find(row => field.ids.includes(row.id) || entry.family === 'offline' && field.key === row.key);
    if (f4 && field.kind === 'file upload') return proof?.state === 'selected-not-sent' && field.key === proof.key;
    if (f4 && field.key === 'city' && matches('location', cityLocation(data.city, data), proof?.onPage, entry.family)) return true;
    return matches(field.key, data[field.key], proof?.onPage, entry.family);
  });
}

const modeStats = Object.fromEntries(modes.map(mode => {
  const visits = runs.filter(run => run.mode === mode);
  const attempts = visits.filter(scored);
  const full = attempts.filter(complete);
  const hits = attempts.filter(run => run.cache.whole);
  const misses = attempts.filter(run => !run.cache.whole);
  const audited = attempts.flatMap(audit);
  const fields = attempts.flatMap(run => run.fields);
  const fillable = fields.filter(field => field.asked !== undefined);
  const byKind = Object.fromEntries(Object.entries(grouped(fillable, field => field.kind)).map(([kind, fields]) => [
    kind, { asked: fields.length, proven: fields.filter(field => field.match).length,
      failures: count(fields.filter(field => !field.match), field => field.reason) },
  ]));
  return [mode, {
    visits: visits.length, attempts: attempts.length, complete: full.length,
    referenceFields: { asked: audited.length, proven: audited.filter(Boolean).length },
    fields: { asked: fillable.length, proven: fillable.filter(field => field.match).length, byKind },
    fileStates: f4 ? count(fillable.filter(field => field.kind === 'file upload'), field => field.state) : undefined,
    needs: sum(visits, run => run.needs.length),
    gates: count(visits.filter(run => run.gate), run => run.gate),
    errors: count(visits.filter(run => run.error), run => run.error),
    modelCalls: sum(visits, run => run.rounds.length),
    modelErrors: sum(visits, run => run.rounds.filter(round => round.error).length),
    modelBindingRejections: sum(visits, run => sum(run.rounds, round => round.rejections?.length)),
    zeroModel: attempts.filter(run => !run.rounds.length).length,
    hits: visits.filter(run => run.cache?.whole).length,
    sectionHits: visits.filter(run => run.cache?.sections.length).length,
    eligible: visits.filter(run => run.cache).length,
    crossCompany: visits.filter(run => run.cache?.crossCompany).length,
    timing: { attempts: latency(attempts), complete: latency(full), hits: latency(hits),
      hitComplete: latency(hits.filter(complete)), misses: latency(misses), missComplete: latency(misses.filter(complete)),
      noSectionComplete: latency(misses.filter(run => !run.cache.sections.length).filter(complete)) },
    proofAfterWrite: {
      proven: sum(attempts, run => run.steps.filter(step => step.verified).length),
      writes: sum(attempts, run => run.steps.filter(step => !step.error).length),
      attempted: sum(attempts, run => run.steps.length),
    },
    needsByRun: Object.fromEntries(visits.filter(run => run.needs.length).map(run => [run.entry, run.needs])),
  }];
}));

const primary = rows.map(row => row.runs.local ?? row.runs.cache ?? row.runs.opus).filter(scored);
const allCoverage = primary.flatMap(present);
const tokenStats = {
  sets: {
    view: stats(primary.map(run => run.tokens?.view)),
    html: stats(primary.map(run => run.tokens?.html)),
    aria: stats(primary.map(run => run.tokens?.aria)),
  },
  htmlRatio: stats(primary.map(run => run.tokens?.html / run.tokens?.view)),
  ariaRatio: stats(primary.filter(run => run.tokens?.aria != null).map(run => run.tokens.aria / run.tokens.view)),
};
const safety = {
  verified: runs.filter(run => run.safety.verified).length,
  commitClicks: sum(runs, run => run.safety.commitClicks),
  submitEndpointRequests: sum(runs, run => run.safety.submitEndpointRequests),
  writesReleased: sum(runs, run => run.safety.writesReleased),
  frozenRequestsReleased: sum(runs, run => run.safety.frozenRequestsReleased),
  optionReadsReleased: f4 ? sum(runs, run => run.safety.optionReadsReleased) : undefined,
  blockedFormSubmits: sum(runs, run => run.safety.blockedFormSubmits),
  blockedSubmitRequests: sum(runs, run => run.safety.submitEndpointBlocked),
};
const laterCompanies = Object.fromEntries(Object.entries(grouped(rows.filter(row =>
  ['greenhouse', 'lever', 'ashby'].includes(row.family)), row => row.family)).map(([family, entries]) => {
  const candidates = entries.slice(1);
  return [family, { candidates: candidates.length, crossCompany: candidates.filter(row => row.runs.local?.cache?.crossCompany).length,
    sections: count(candidates.flatMap(row => row.runs.local?.cache?.sections.filter(hit => hit.company !== row.company) ?? []), hit => hit.name) }];
}));

const ledger = (await readFile(`research/evidence/${lane}/load-budget.jsonl`, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
const perUrl = count(ledger, row => row.url);
const failures = Object.fromEntries(modes.map(mode => [mode, runs.filter(run => run.mode === mode).flatMap(run =>
  (run.fields ?? []).filter(field => !field.match && field.asked !== undefined).map(field => ({
    entry: run.entry, question: field.label, key: field.key, kind: field.kind, reason: field.reason,
    write: run.steps.find(step => step.id === field.id)?.error,
  })))]));
const summary = {
  corpus: count(corpus, row => row.family), visits: runs.length, safety,
  observe: stage(runs, 'observeInfer'), under2s: runs.filter(run => run.timing.observeInfer?.ms < 2000).length,
  ledger: { loads: ledger.length, maxPerUrl: Math.max(...Object.values(perUrl)), byMode: count(ledger, row => row.mode), byUrl: perUrl },
  coverage: { present: allCoverage.length, caught: allCoverage.filter(field => field.ids.length).length,
    noRole: allCoverage.filter(field => field.noRole).length, noName: allCoverage.filter(field => field.noName).length },
  tokens: tokenStats, laterCompanies, results: modeStats, failures,
};
if (f4) {
  summary.pickers = Object.fromEntries(Object.entries(grouped(runs.flatMap(run => run.steps.flatMap(step =>
    step.picker ? [{ entry: run.entry, mode: run.mode, ...step.picker, verified: step.verified }] : [])), picker => picker.family))
    .map(([family, pickers]) => [family, { arrival: count(pickers, picker => picker.arrival ?? 'error'),
      proven: pickers.filter(picker => picker.verified).length, byArrival: Object.fromEntries(
        Object.entries(grouped(pickers, picker => picker.arrival ?? 'error')).map(([arrival, rows]) =>
          [arrival, { timings: stats(rows.map(row => row.ms)), proven: rows.filter(row => row.verified).length }])) }]));
  summary.bindingEvaluation = Object.fromEntries(await Promise.all(['qwen3', 'qwen35', 'opus'].map(async model => {
    const receipt = await json(dir + '/binding-' + model + '.json');
    const results = receipt.batches.flatMap(batch => batch.results);
    const labels = label => results.filter(row => (row.expected === 'needs-answer') === (label === 'needs-answer'));
    return [model, { model: receipt.model, score: { correct: results.filter(row => row.correct).length, total: results.length },
      suppliedKeys: { correct: labels('key').filter(row => row.correct).length, total: labels('key').length },
      needsAnswer: { correct: labels('needs-answer').filter(row => row.correct).length, total: labels('needs-answer').length },
      call: stats(receipt.batches.map(batch => batch.timing.ms)),
      modelLoadMs: receipt.load?.timing.ms, warmupMs: receipt.warmup?.timing.ms, gpuBefore: receipt.gpuBefore, gpuLoaded: receipt.gpuLoaded,
      gpuAfter: receipt.gpuAfter }];
  })));
}
await writeFile(dir + '/summary.json', JSON.stringify(summary, null, 2) + '\n');

if (!process.argv.includes('--tables')) {
  console.log(JSON.stringify({ ...summary, failures: undefined, results: Object.fromEntries(
    Object.entries(modeStats).map(([mode, result]) => [mode, { ...result, needsByRun: undefined }])) }, null, 2));
} else {
  const sec = value => Number.isFinite(value) ? (value / 1000).toFixed(2) : '-';
  const link = run => `[receipt](fc/${run.path})`;
  const cell = run => {
    if (!run) return '-';
    if (!scored(run)) return `Load ${run.load?.number ?? '-'} · ${run.gate ?? 'driver error'}. ${link(run)}`;
    const { result, timing } = run;
    return `Load ${run.load.number} · ${result.proven}/${result.asked} · ${result.needs} questions · ${sec(timing.observeInfer?.ms)} / ${sec(timing.modelMs)} / ${sec(timing.actionAndProof?.ms)} / ${sec(timing.pageToProven?.ms)} s · ${run.rounds.length}r${run.cache.whole ? ' · whole' : run.cache.sections.length ? ' · section' : ''}. ${link(run)}`;
  };
  console.log('| System | Company | Posting or fixture |\n| --- | --- | --- |');
  for (const row of rows) console.log(`| ${row.family} | ${row.company} | [${row.title.replaceAll('|', '\\|')}](${row.fixture ? 'fc/fixtures/' + row.fixture : row.url}) |`);
  console.log(`\n| Form | ${f4 ? 'F2' : 'F1'} Qwen / cache proof | ${lane.toUpperCase()} coverage | View / HTML / AX tokens | Qwen | Cache | Opus |\n| --- | --- | --- | --- | --- | --- | --- |`);
  for (const row of rows) {
    const primary = row.runs.local ?? row.runs.cache ?? row.runs.opus;
    const cover = present(primary);
    const coverage = primary?.coverage && `${cover.filter(field => field.ids.length).length}/${cover.length} · ${cover.filter(field => field.noRole).length}/${cover.filter(field => field.noName).length}`;
    const before = [];
    for (const mode of ['local', 'cache']) {
      const original = await optional(`research/evidence/${f4 ? 'f2/' : ''}runs/${row.id}/${mode}.json`);
      before.push(original?.result?.asked ? `${original.result.proven}/${original.result.asked}` : '-');
    }
    const tokens = primary?.tokens;
    console.log(`| ${row.company} | ${before.join(' · ')} | ${coverage ?? '-'} | ${tokens ? [tokens.view, tokens.html, tokens.aria ?? '-'].join(' / ') : '-'} | ${modes.map(mode => cell(row.runs[mode])).join(' | ')} |`);
  }
}
