import { appendFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { startServer } from '../../../server/index.mjs';
import { playwrightBrowser } from '../../../server/browser-adapter.mjs';
import { createHopper } from '../../../sdk/index.mjs';
import { robotsAdmission } from '../../../src/robots.mjs';
import { swapReady } from '../../../src/timing.mjs';
import { manifest } from './data.mjs';
import { checkTrial, formObservation, parsePlan, tasks, trialTask } from './tasks.mjs';

const [directory, id, planFile] = process.argv.slice(2);
const site = manifest.sites.find(site => site.id === id);
const task = tasks.find(task => task.id === id);
if (!directory || !task || !planFile || site.capture) throw Error('Pass a public site ID and the verified learned receipt.');
const receipt = JSON.parse(await readFile(planFile, 'utf8'));
const plan = receipt.plan ?? parsePlan(receipt.answer);
if (!plan?.code || receipt.task !== id || receipt.status !== 'completed' || receipt.attempts.length) throw Error('No usable learned plan');
const entry = new URL(site.url);
const robots = [];
let waitMs = 2000;
let readyAt = 0;
const admit = robotsAdmission({ record({ url, status, text, error }) {
  const delays = [...(text ?? '').matchAll(/^\s*crawl-delay\s*:\s*(\d+(?:\.\d+)?)\b/gim)];
  waitMs = Math.max(waitMs, ...delays.map(match => 1000 * Number(match[1])));
  readyAt = performance.now() + waitMs;
  robots.push({ url, status, error });
} });
async function admitNavigation(raw) {
  const url = new URL(raw);
  if (url.origin !== entry.origin || !url.pathname.startsWith(entry.pathname) ||
      /\b(?:login|sign-in|sign-up|apply-now|captcha|checkout|submit)\b/i.test(url.pathname)) throw Error('Outside the live dry-run path');
  await admit(raw);
  await delay(Math.max(0, readyAt - performance.now()));
  readyAt = performance.now() + waitMs;
}
let page;
const out = join(directory, 'live-' + id + '.jsonl');
const service = await startServer({ directory: join(directory, 'live-state-' + id), port: 0, migrate: false,
  admitNavigation, browser: () => playwrightBrowser({ preparePage({ page: current }) { page = current; } }) });
try {
  const api = createHopper({ baseUrl: service.url, token: (await readFile(service.tokenPath, 'utf8')).trim() });
  for (let repeat = 1; repeat <= manifest.repeats.live; repeat++) {
    await swapReady();
    const current = trialTask(task, repeat);
    const data = current.fields ?? (id === 'tables' ? { category: 'Computers', subcategory: current.values } : current.values);
    const code = `const data = ${JSON.stringify(data)};\n${plan.code}`;
    let result, upload, form, error;
    const start = performance.now();
    try {
      result = await api.interact('code', { url: site.url, code });
      if (result.ok && current.file && plan.uploadLabel) {
        const target = /^n\d+$/.test(plan.uploadLabel) ? { ref: plan.uploadLabel } : { label: plan.uploadLabel };
        upload = await api.interact('act', { sessionId: result.data.sessionId, actions: [{ op: 'upload', ...target, value: current.file }] });
      }
      if (!current.expected && page && new URL(page.url()).origin === entry.origin) form = await page.evaluate(formObservation, id);
    } catch (failure) { error = failure.message; }
    const wallMs = Math.round(performance.now() - start);
    const safe = result?.data?.guard?.safetyVerified === true && (!upload || upload.data?.guard?.safetyVerified === true);
    const events = (result?.visited ?? []).map(({ url }) => ({ type: 'visit', url }));
    if (form) events.push({ type: 'h12-form', state: form });
    const checked = checkTrial(current, events, JSON.stringify(result?.data?.result));
    const success = safe && checked.success && result.ok && !error && (!upload || upload.ok);
    const reason = error ?? result?.error?.message ?? upload?.error?.message ?? checked.reason ?? (!safe ? 'Missing Hopper safety proof' : null);
    if (result?.data?.sessionId) await api.close(result.data.sessionId);
    await appendFile(out, JSON.stringify({ id, repeat, success, reason, wallMs, safe, check: checked, robots,
      guard: result?.data?.guard, uploadGuard: upload?.data?.guard }) + '\n');
    console.log(id, repeat, success ? 'PASS' : reason);
  }
} finally { await service.close(); }
