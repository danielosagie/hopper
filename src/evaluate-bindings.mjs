import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { compatible, validateBinding } from './bind.mjs';
import { bindingRequest, local, opus, opusProbe, qwen3, qwen35, startLocal } from './model.mjs';
import { measured, swapReady } from './timing.mjs';

const dir = 'evidence/f4';
const labels = JSON.parse(await readFile(dir + '/binding-labels.json'));
const profile = JSON.parse(await readFile('fixtures/profile.json'));
const batches = new Map();
for (const [index, label] of labels.entries()) {
  const fields = batches.get(label.source) ?? [];
  fields.push({ ...label, id: index + 1, choices: [] });
  batches.set(label.source, fields);
}
const warmSchema = { type: 'object', properties: { ready: { const: 'skip' } }, required: ['ready'], additionalProperties: false };
const gpu = () => execFileSync('/usr/lib/wsl/lib/nvidia-smi', [
  '--query-gpu=memory.used,memory.free', '--format=csv,noheader,nounits',
], { encoding: 'utf8' }).trim();

async function evaluate(receipt, ask) {
  for (const [source, fields] of batches) {
    await swapReady();
    const request = bindingRequest(fields, profile, compatible);
    const run = await measured(() => ask(request.input, request.schema));
    const results = fields.map(field => {
      const output = run.value?.bindings[field.id];
      const accepted = validateBinding(field, output, profile);
      const answer = accepted === 'skip' || accepted?.['needs-answer'] ? 'needs-answer' : accepted;
      return { id: field.id, expected: field.label, answer, correct: answer === field.label };
    });
    receipt.batches.push({ source, request, ...run, results });
  }
}

const save = (name, value) => writeFile(dir + '/binding-' + name + '.json', JSON.stringify(value, null, 2) + '\n');
async function localModels() {
  for (const [name, model] of [['qwen3', qwen3], ['qwen35', qwen35]]) {
    const receipt = { model: model.name, gpuBefore: gpu(), batches: [] };
    const server = await startLocal({ model, logPath: dir + '/runtime-' + name + '.log' });
    receipt.load = server.timing;
    try {
      if (server.timing.error) throw Error(server.timing.error);
      receipt.gpuLoaded = gpu();
      receipt.warmup = await measured(() => local('Reply with {"ready":"skip"}.', server.url, warmSchema, model));
      if (receipt.warmup.error) throw Error(receipt.warmup.error);
      await evaluate(receipt, (input, schema) => local(input, server.url, schema, model));
    } catch (error) {
      receipt.error = String(error);
    } finally {
      receipt.shutdown = await measured(server.stop);
      receipt.gpuAfter = gpu();
      await save(name, receipt);
    }
  }
}

if (process.argv.includes('--opus')) {
  const receipt = { model: 'claude-opus-5-5', preflight: await measured(opusProbe), batches: [] };
  if (!receipt.preflight.error) await evaluate(receipt, opus);
  await save('opus', receipt);
} else await localModels();
