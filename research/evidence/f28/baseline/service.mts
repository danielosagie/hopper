import { execFileSync } from 'node:child_process';
import { timingSafeEqual } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { FcRequest, FcResult } from '../src/platforms/learn-fc.js';
import type { TaskReference } from '../src/platforms/task-draft.js';
import type { strictReplay } from './fc-strict-replay.js';

let last = performance.now();
function mark(phase: string) {
  const now = performance.now();
  process.stdout.write(JSON.stringify({ phase, elapsedMs: Math.round(now), phaseMs: Math.round(now - last) }) + '\n');
  last = now;
}
mark('service-entry');
const fcPin = '82b040567c1eb4f3a5fc1a1dc2fd72cf0f6c8e42';
const root = process.env.ANORHA_FC_ROOT;
const config = process.env.ANORHA_FC_FIXTURES;
const port = Number(process.env.ANORHA_FC_PORT);
const token = process.env.ANORHA_FC_TOKEN;
if (!root || !config || !token || !Number.isInteger(port) || port < 1 || port > 65535)
  throw new Error('Set ANORHA_FC_ROOT, ANORHA_FC_FIXTURES, ANORHA_FC_PORT and ANORHA_FC_TOKEN.');
if (execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim() !== fcPin)
  throw new Error(`Check out fc at ${fcPin}.`);
execFileSync('git', ['diff', '--quiet', fcPin, '--', 'integrations/tray', 'server', 'src', 'extension', 'package-lock.json'],
  { cwd: root });
mark('config-and-git');
const { emitTray } = await import(pathToFileURL(resolve(root, 'integrations/tray/emit.mjs')).href);
mark('fc-emitter-import');
const { launch } = await import(pathToFileURL(resolve(root, 'server/browser-adapter.mjs')).href) as { launch: NonNullable<Parameters<typeof strictReplay>[4]> };
mark('fc-browser-adapter-import');
const { platformManifestSchema } = await import('../src/platforms/manifest.ts');
mark('tray-manifest-import');
const { judgePair } = await import('./fc-strict-replay.ts');
mark('tray-strict-judge-import');
const fixtures: Record<string, { entryUrl: string; html: string }> = JSON.parse(await readFile(config, 'utf8'));
mark('fixture-config');
const authorization = Buffer.from(`Bearer ${token}`);

/** F16 emits this disclosure even when Category already exposed SKU. Omit it
 * only after both offline runs skipped its body, then judge the smaller script. */
function withoutUnusedFacebookDisclosure(task: TaskReference, failure: string | undefined): TaskReference | undefined {
  const lines = task.source.split('\n');
  const declarationLine = lines.findIndex(line => line.startsWith('  const details = page.getByRole("button", { name: "More details '));
  if (declarationLine < 0 || failure !== `TASK_BRANCH_UNEXERCISED: The if on line ${declarationLine + 2}:3 ran on neither product.` ||
    lines.slice(declarationLine + 1, declarationLine + 4).join('\n') !== '  if (await details.isVisible()) {\n    await details.click();\n  }') return;
  lines.splice(declarationLine, 4);
  const steps = (task.definition.steps as Array<{ fromLine: number; toLine: number }>).map(step => ({
    ...step,
    fromLine: step.fromLine > declarationLine + 1 ? step.fromLine - 4 : step.fromLine,
    toLine: step.toLine > declarationLine + 1 ? step.toLine - 4 : step.toLine,
  }));
  return { source: lines.join('\n'), definition: { ...task.definition, steps } };
}

async function compile(input: FcRequest): Promise<FcResult> {
  const start = performance.now();
  let compileMs: number | undefined;
  let task: TaskReference | undefined;
  const elapsed = () => Math.round(performance.now() - start);
  try {
    const manifest = platformManifestSchema.parse(input.manifest);
    const fixture = Object.hasOwn(fixtures, manifest.id) ? fixtures[manifest.id] : undefined;
    if (!fixture || input.entryUrl && new URL(input.entryUrl).href !== new URL(fixture.entryUrl).href)
      throw new Error('FC_FIXTURE_UNAVAILABLE: No captured form matches this pack and entry URL.');
    const file = resolve(dirname(config!), fixture.html);
    const html = await readFile(file, 'utf8');
    const output = await mkdtemp(join(tmpdir(), 'anorha-fc-'));
    try {
      // The F16 emitter samples listing controls. The strict judge receives the full mapped item.
      const item = Object.fromEntries(['title', 'price', 'description', 'category', 'condition', 'sku', 'photoPaths']
        .filter(key => Object.hasOwn(input.params, key)).map(key => [key, input.params[key]]));
      await emitTray(file, item, output);
      const source = await readFile(join(output, 'post.ts'), 'utf8');
      const definition = JSON.parse(await readFile(join(output, 'post.json'), 'utf8'));
      if (new URL(definition.entryUrl).href !== new URL(fixture.entryUrl).href)
        throw new Error('FC_ENTRY_MISMATCH: The capture declares a different listing form.');
      task = { source, definition: { ...definition, site: manifest.id } };
      compileMs = elapsed();
    } finally {
      await rm(output, { recursive: true, force: true });
    }
    const items = [input.params, input.verifyParams];
    const offlineStart = performance.now();
    let result = await judgePair(task, manifest, items, html, launch);
    if (manifest.id === 'facebook_marketplace') {
      const reduced = withoutUnusedFacebookDisclosure(task, result.failure);
      if (reduced) {
        task = reduced;
        result = await judgePair(task, manifest, items, html, launch);
      }
    }
    const offlineItems = result.rows.map(({ elapsedMs, commitClicks, result: replay }) => ({
      elapsedMs, commitClicks, matched: replay.task?.fields.filter(field => field.matches).length ?? 0, fields: replay.task?.fields.length ?? 0,
    }));
    return { task, compileMs, modelCalls: 0, offlineMs: Math.round(performance.now() - offlineStart), offlineItems,
      offline: result.failure ? 'failed' : 'passed', failure: result.failure };
  } catch (error) {
    const failure = (error instanceof Error ? error.message : String(error)).slice(0, 1200);
    return { task, compileMs: compileMs ?? elapsed(), modelCalls: 0, offline: task ? 'failed' : 'unavailable', failure };
  }
}

let compiling = false;
const server = createServer(async (request, response) => {
  const supplied = Buffer.from(request.headers.authorization ?? '');
  if (request.method !== 'POST' || request.url !== '/compile' || supplied.length !== authorization.length ||
    !timingSafeEqual(supplied, authorization)) {
    response.writeHead(403).end();
    return;
  }
  if (compiling) { response.writeHead(409).end(); return; }
  compiling = true;
  try {
    let size = 0;
    const chunks: Buffer[] = [];
    for await (const chunk of request) {
      size += chunk.length;
      if (size > 1024 * 1024) { response.writeHead(413).end(); return; }
      chunks.push(chunk);
    }
    const result = await compile(JSON.parse(Buffer.concat(chunks).toString('utf8')));
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(result));
  } catch {
    response.writeHead(400).end();
  } finally {
    compiling = false;
  }
});
await new Promise<void>((resolve, reject) => {
  server.on('error', reject);
  server.listen(port, '127.0.0.1', resolve);
});
mark('listener-ready');
process.stdout.write(`fc learner listening on 127.0.0.1:${port}\n`);
try {
  await fetch(`http://127.0.0.1:${port}/compile`, { method: 'POST' });
  mark('loopback-round-trip');
  const browser = await launch();
  mark('isolated-chromium-launch');
  await browser.close();
  mark('isolated-chromium-close');
} finally {
  server.close();
}
