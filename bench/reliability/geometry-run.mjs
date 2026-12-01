import { execFileSync } from 'node:child_process';
import { appendFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { loadavg } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { browser, evaluator } from '../miniwob/runtime.mjs';
import { geometryPlan } from './geometry-plan.mjs';
import { episodeResult } from './outcome.mjs';
import { readLines, verifyMiniCheckout } from './bench-input.mjs';

const { values: { split, campaign, checkout, chromium, out } } = parseArgs({ options: {
  split: { type: 'string' }, campaign: { type: 'string' }, checkout: { type: 'string' },
  chromium: { type: 'string' }, out: { type: 'string' },
} });
if (!['training', 'heldOut'].includes(split) || !campaign || !checkout || !chromium || !out) {
  throw Error('Pass --split training or heldOut, --campaign, --checkout, --chromium and --out.');
}
const splitPath = 'bench/reliability/geometry-split.json';
const frozenBy = execFileSync('git', ['log', '-1', '--format=%H', '--', splitPath], { encoding: 'utf8' }).trim();
const spec = JSON.parse(execFileSync('git', ['show', frozenBy + ':' + splitPath]));
const code = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
verifyMiniCheckout(checkout, { revision: spec.faramaRevision });
process.env.HOPPER_CHROMIUM = chromium;
let worker;
const judge = evaluator(join(campaign, 'miniwob-venv/bin/python'), checkout);
await mkdir(resolve(out), { recursive: true });
const root = await mkdtemp(join(resolve(out), 'browser-'));
const path = join(resolve(out), split + '.jsonl');
const existing = await readLines(path).catch(error => {
  if (error.code !== 'ENOENT') throw error;
  return [];
});
if (existing.some(row => row.code !== code)) throw Error('Use a new output directory for a changed geometry program.');
const completed = new Set(existing.map(row => row.task + '/' + row.seed));
try {
  for (const task of spec[split]) {
    for (const seed of spec[split + 'Seeds']) {
      if (completed.has(task + '/' + seed)) continue;
      const at = performance.now(), load = loadavg(), deadline = Date.now() + 120_000;
      const trial = await mkdtemp(join(root, 'trial-'));
      let state, grade, score = null, claim, reason, writesReleased = null;
      const actions = [];
      let instruction;
      try {
        if (!worker || !worker.available()) {
          await worker?.close();
          worker = browser(checkout);
          await worker.opened;
        }
        ({ instruction } = await worker.request('next', { directory: trial, task, seed, deadline }));
        state = await worker.request('geometry');
        for (let attempt = 0; attempt < 6; attempt++) {
          const last = actions.at(-1)?.action;
          const plan = geometryPlan(instruction, state, attempt, last);
          if (!plan?.length) break;
          for (const action of plan) {
            const result = await worker.request('geometryAction', action);
            actions.push({ action, result });
            if (result.guard?.writesReleased > 0) throw Error('Geometry action released a write.');
          }
          const submit = state.controls.find(control => /^submit$/i.test(control.label));
          const final = plan.at(-1);
          if (!submit || final.op === 'click' && final.at.x === submit.box.x + submit.box.width / 2 &&
              final.at.y === submit.box.y + submit.box.height / 2) {
            claim = { status: 'done', reason: null };
            break;
          }
          state = await worker.request('geometry');
        }
        claim ??= { status: 'unknown', reason: 'No measured plan verified the rendered geometry.' };
      } catch (error) {
        reason = error.message;
        if (instruction) claim = { status: 'unknown', reason };
      } finally {
        try {
          if (instruction) {
            grade = await worker.request('submit', { cutoff: Date.now(), timedOut: Date.now() >= deadline });
            writesReleased = grade.writesReleased ?? null;
            score = Number(await judge.score(grade) === 1);
            reason ??= claim?.reason ?? grade.reason ?? (score === 0 ? 'Farama reward did not verify completion.' : null);
          }
        } catch (error) {
          reason = error.message;
          score = null;
        }
        if (worker?.available()) await worker.request('discard').catch(() => {});
        await rm(trial, { recursive: true, force: true });
      }
      const row = { task, seed, split, freeze: frozenBy, code, revision: spec.faramaRevision, load, loadEnd: loadavg(),
        ms: performance.now() - at, instruction, actions, grade, score, ...episodeResult({ claim, score, reason, writesReleased }) };
      if (split === 'training') row.scene = state && { ...state, canvases: state.canvases.map(({ rgba, ...details }) => details) };
      await appendFile(path, JSON.stringify(row) + '\n');
      console.log(JSON.stringify({ task, seed, status: row.endState, score, reason, ms: row.ms, load: row.load[0] }));
    }
  }
} finally {
  await Promise.all([worker?.close(), judge.close()]);
  await rm(root, { recursive: true, force: true });
}
