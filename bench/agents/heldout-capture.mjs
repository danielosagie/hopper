import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { robotsAdmission, robotsUserAgent } from '../../src/robots.mjs';
import { swapReady } from '../../src/timing.mjs';

const [output, suite = 'heldout'] = process.argv.slice(2);
if (!output) throw Error('Pass the directory for held-out replay bodies and manifest.');
if (!['heldout', 'heldout-h10b'].includes(suite)) throw Error('Unknown held-out task set.');
const fixtures = await import('./' + suite + '/fixtures.mjs');
const replay = fixtures.replay ?? (await import('./' + suite + '/tasks.mjs')).replay;
const directory = resolve(output);
const sha256 = value => createHash('sha256').update(value).digest('hex');
const resources = {};
const robots = [];
const pacing = new Map();
const admit = robotsAdmission({
  record({ url, status, text, error }) {
    const origin = new URL(url).origin;
    // Honor any published delay, including one listed for a different crawler.
    const delays = [...(text ?? '').matchAll(/^\s*crawl-delay\s*:\s*(\d+(?:\.\d+)?)\b/gim)];
    const intervalMs = Math.max(2000, ...delays.map(([, seconds]) => Math.ceil(Number(seconds) * 1000)));
    pacing.set(origin, { intervalMs, finished: performance.now() });
    robots.push({ url, status, policySha256: text === undefined ? undefined : sha256(text), intervalMs, error });
  },
});

await mkdir(directory, { recursive: true });
for (const { source, mirror, paths } of replay) {
  const upstream = new URL(source);
  const local = new URL(mirror);
  if (source !== upstream.origin || upstream.protocol !== 'https:' || mirror !== local.origin ||
      !/^127\.0\.0\.\d+$/.test(local.hostname) || local.protocol !== 'http:' || local.port !== '8765') {
    throw Error('Invalid held-out replay origins: ' + source + ' and ' + mirror);
  }
  for (const path of paths) {
    const url = new URL(path, source);
    if (url.origin !== source || url.hash || !path.startsWith('/')) throw Error('Invalid replay path: ' + path);
    await swapReady();
    await admit(url.href);
    const pace = pacing.get(source);
    await delay(Math.max(0, pace.finished + pace.intervalMs - performance.now()));
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: { 'User-Agent': robotsUserAgent } });
    if (!response.ok || !response.headers.get('content-type')?.startsWith('text/html')) {
      throw Error('Expected an HTML page, got HTTP ' + response.status + ' at ' + url);
    }
    const original = await response.text();
    pace.finished = performance.now();
    const body = original.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
      .replaceAll(source, mirror).replaceAll('//' + upstream.host + '/', mirror + '/');
    const key = mirror + url.pathname + url.search;
    const type = 'text/html; charset=utf-8';
    const sha = sha256(body);
    resources[key] = { source: url.href, type, sha256: sha, originalSha256: sha256(original), bytes: Buffer.byteLength(body) };
    await writeFile(join(directory, sha), body);
  }
}
const manifest = { capturedAt: new Date().toISOString(), robots, resources };
await writeFile(join(directory, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
