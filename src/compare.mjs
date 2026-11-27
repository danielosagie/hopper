import { execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { bindingRequest, opus, qwen35, startLocal } from './model.mjs';
import { measured, swapReady } from './timing.mjs';

const dir = process.env.FC_EVIDENCE ?? 'evidence/f2';
const read = async path => JSON.parse(await readFile(path, 'utf8'));
const corpus = await read('fixtures/corpus-f2.json');
const samples = new Map();
for (const entry of corpus) {
  const inputs = samples.get(entry.family) ?? [];
  if (inputs.length >= 3) continue;
  const run = await read(`${dir}/runs/${entry.id}/local.json`).catch(err => {
    if (err.code !== 'ENOENT') throw err;
    return null;
  });
  if (!run?.bindingRequest || !run.rounds[0]?.bindings) continue;
  const { input, schema } = run.bindingRequest;
  const dataLine = input.match(/^DATA (.*)$/m);
  const fieldsAt = input.indexOf('\nFIELDS ');
  if (!dataLine || fieldsAt === -1) continue;
  const fields = input.slice(input.indexOf('\n', fieldsAt + 1) + 1).trim().split('\n')
    .map(row => {
      const [id, kind, question, requirement, options] = JSON.parse(row);
      return { id, kind, question, required: requirement === 'required', options, choices: [] };
    });
  const request = bindingRequest(fields, JSON.parse(dataLine[1]),
    (field, key) => schema.properties[field.id].enum.includes(key));
  inputs.push({ entry: run.entry, request });
  samples.set(entry.family, inputs);
}

const gpu = () => measured(async () => {
  const bin = process.env.FC_NVIDIA_SMI ?? '/usr/lib/wsl/lib/nvidia-smi';
  const { stdout } = await promisify(execFile)(bin, ['--query-gpu=name,memory.used,memory.total', '--format=csv,noheader,nounits']);
  const [name, used, total] = stdout.trim().split(', ');
  return { name, usedMiB: +used, totalMiB: +total };
});

const rows = [...samples.values()].flat();
if (!rows.length) throw Error('No measured binding inputs in ' + dir);
const receipt = { model: qwen35.name, gpuBefore: await gpu(), comparisons: [] };
const server = await startLocal({ model: qwen35, logPath: dir + '/runtime-qwen35.log' });
receipt.load = server.timing;
try {
  if (server.timing.error) throw Error(server.timing.error);
  receipt.gpuLoaded = await gpu();
  receipt.warmup = await measured(() => server.ask('Reply with {"ready":"skip"}.', {
    type: 'object', properties: { ready: { const: 'skip' } }, required: ['ready'], additionalProperties: false,
  }));
  if (receipt.warmup.error) throw Error(receipt.warmup.error);
  for (const run of rows) {
    await swapReady();
    const { input, schema } = run.request;
    const qwen35Result = await measured(() => server.ask(input, schema));
    receipt.comparisons.push({ entry: run.entry, baseline: `runs/${run.entry}/local.json`, qwen35: qwen35Result });
  }
} catch (error) {
  receipt.error = String(error);
} finally {
  receipt.shutdown = await measured(server.stop);
  receipt.gpuAfter = await gpu();
}

for (const row of receipt.comparisons) {
  const { request } = rows.find(candidate => candidate.entry === row.entry);
  row.opus = await measured(() => opus(request.input, request.schema, request));
}
await writeFile(dir + '/model-comparison.json', JSON.stringify(receipt, null, 2) + '\n');
console.log(`Compared ${receipt.comparisons.length} saved binding requests`, receipt.error ?? '');
