import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { solDefault } from '../codex.mjs';

const directories = process.argv.slice(2);
if (!directories.length) throw Error('Pass the Windows receipt directory.');
const sample = JSON.parse(await readFile(new URL('sample.json', import.meta.url)));
const read = async path => JSON.parse(await readFile(path, 'utf8'));
const runs = new Map();
let original;
for (const directory of directories) {
  const manifest = await read(join(directory, 'manifest.json'));
  original ??= manifest;
  for (const field of ['freeze', 'artifact', 'timeout', 'steps', 'vision']) {
    if (original[field] !== manifest[field]) throw Error('Combine only receipts from the same Windows benchmark build.');
  }
  const files = (await readdir(directory)).filter(name => name.endsWith('.json') && name !== 'manifest.json');
  for (const trial of await Promise.all(files.map(name => read(join(directory, name))))) {
    if (trial.freeze !== manifest.freeze) throw Error('The receipt task sample differs from its manifest.');
    runs.set([trial.model, trial.task, trial.mode].join(':'), trial);
  }
}
const receipts = [...runs.values()];

const percentile = (values, p) => {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  if (p === 0.5 && sorted.length % 2 === 0) {
    return (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
  }
  return sorted[Math.ceil(p * sorted.length) - 1];
};
const stats = values => ({ count: values.filter(Number.isFinite).length, median: percentile(values, 0.5), p95: percentile(values, 0.95) });
const splits = ['development', 'held-out'];
const groups = [];
const models = receipts.some(row => row.model === solDefault) ? [...sample.models, solDefault] : sample.models;
for (const model of models) {
  for (const mode of sample.modes) {
    for (const split of splits) {
      const planned = sample.tasks.filter(task => task.split === split).length;
      const trials = receipts.filter(trial => trial.model === model && trial.mode === mode && trial.split === split);
      const scored = trials.filter(trial => trial.status === 'scored');
      const started = trials.filter(trial => trial.initialMetrics);
      const events = started.flatMap(trial => trial.metrics?.eventToViewMs ?? []);
      const steps = started.flatMap(trial => trial.steps);
      const usage = started.filter(trial => Number.isFinite(trial.usage?.input) && Number.isFinite(trial.usage?.output));
      const usageSteps = usage.reduce((total, trial) => total + trial.steps.length, 0);
      const tokens = key => usage.reduce((total, trial) => total + trial.usage[key], 0);
      const cpu = started.filter(trial => trial.metrics?.uptimeMs > trial.initialMetrics.uptimeMs).map(trial =>
        100 * (trial.metrics.cpuMs - trial.initialMetrics.cpuMs) / (trial.metrics.uptimeMs - trial.initialMetrics.uptimeMs));
      const byPhase = {};
      for (const trial of trials.filter(trial => trial.status !== 'scored')) {
        byPhase[trial.phase] = (byPhase[trial.phase] ?? 0) + 1;
      }
      groups.push({ model, mode, split, planned, receipts: trials.length, started: started.length, scored: scored.length,
        successes: scored.filter(trial => trial.success).length, blocked: byPhase, actions: stats(started.map(trial => trial.actions)),
        toolCalls: steps.length, observations: stats(steps.map(step => step.observeMs)),
        modelGaps: stats(steps.map(step => step.modelMs)), acts: stats(steps.map(step => step.actMs)),
        inputTokensPerToolCall: usageSteps ? tokens('input') / usageSteps : null,
        outputTokensPerToolCall: usageSteps ? tokens('output') / usageSteps : null,
        usageEpisodes: usage.length, rssMiB: stats(started.map(trial => trial.metrics?.rssKiB / 1024)),
        peakRssMiB: stats(started.map(trial => trial.metrics?.peakRssKiB / 1024)), cpuPercent: stats(cpu),
        eventLatency: stats(events), fullRead: stats(started.flatMap(trial => trial.metrics?.fullReads ?? [])),
        capturedImages: steps.filter(step => step.image).length, visionPoints: steps.filter(step => step.result.source === 'vision').length,
        foregroundAtSetup: started.filter(row => row.initialMetrics.ownedForeground).length,
        synthetic: steps.filter(step => step.result.fallback).length,
        nativeFallback: steps.filter(step => step.result.providerFallback).length });
    }
  }
}
process.stdout.write(JSON.stringify(groups, null, 2) + '\n');
