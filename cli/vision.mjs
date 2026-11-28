import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { visionBrowser } from '../src/vision-browser.mjs';
import { localVision, opusVision } from '../src/vision-model.mjs';
import { visionSession } from '../src/vision.mjs';

export async function runVision(args) {
  const { positionals, values } = parseArgs({ args, allowPositionals: true, options: {
    headed: { type: 'boolean' }, steps: { type: 'string' }, learn: { type: 'string' },
    replay: { type: 'string' }, evidence: { type: 'string' }, 'model-url': { type: 'string' },
    'local-model': { type: 'string' }, 'cloud-fallback': { type: 'boolean' },
  } });
  const [url] = positionals;
  if ((values.replay && (positionals.length || values.steps || values.learn)) ||
    (!values.replay && (positionals.length !== 1 || values.learn && !values.steps))) {
    throw Error('Pass a URL and optional steps, or pass --replay with a saved skill.');
  }
  const steps = values.steps && JSON.parse(await readFile(values.steps, 'utf8'));
  if (values.steps && (!Array.isArray(steps) || !steps.length || steps.length > 50)) throw Error('Supply one to 50 typed steps.');
  const access = [];
  const browser = await visionBrowser({ headed: values.headed, allowCloudScreenshots: values['cloud-fallback'],
    record: entry => access.push(entry) });
  try {
    const tab = await browser.tab();
    const directory = values.evidence;
    if (directory) await mkdir(directory, { recursive: true, mode: 0o700 });
    let index = 0;
    const session = visionSession(tab, {
      model: localVision(values['model-url'], { model: values['local-model'] ?? 'showui-2b-q4_k_m' }),
      fallback: values['cloud-fallback'] ? opusVision : undefined,
      async evidence({ before, after }) {
        if (!directory) return;
        const name = String(++index).padStart(2, '0');
        const receipt = { before: join(directory, name + '-before.png') };
        await writeFile(receipt.before, before, { mode: 0o600 });
        if (after) {
          receipt.after = join(directory, name + '-after.png');
          await writeFile(receipt.after, after, { mode: 0o600 });
        }
        return receipt;
      },
    });
    let result;
    if (values.replay) result = await session.replay(values.replay);
    else if (values.learn) result = await session.learn(url, steps, values.learn);
    else {
      await session.open(url);
      if (!steps) {
        const { view, canvas } = await session.compile();
        result = { view, canvas };
      } else {
        const actions = [];
        for (const intent of steps) {
          const action = await session.act(intent);
          actions.push(action);
          if (action.check?.pass === false) break;
        }
        result = { pass: actions.length === steps.length && actions.every(action => action.check?.pass !== false), steps: actions };
      }
    }
    console.log(JSON.stringify({ ...result, access, audit: browser.counts }, null, 2));
    if (result.pass === false) process.exitCode = 1;
  } finally { await browser.close(); }
}
