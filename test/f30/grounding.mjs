import { readFile } from 'node:fs/promises';
import { localVision, opusVision } from '../../src/vision-model.mjs';

const key = JSON.parse(await readFile(new URL('./grounding-key.json', import.meta.url), 'utf8'));
const provider = process.argv[2];
const ask = { local: () => localVision(undefined, { model: 'qwen2.5-vl-3b-q4_k_m' }), opus: () => opusVision }[provider]?.();
if (!ask) throw Error('Use local or opus');
for (const { image, target, box } of key) {
  const bytes = await readFile(new URL('../../research/evidence/f30/' + image, import.meta.url));
  const started = performance.now();
  try {
    const reply = await ask({ image: bytes, target, width: 1200, height: 780, publicRead: true });
    const { x, y } = reply;
    const correct = box ? x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3] : x === -1 && y === -1;
    console.log(JSON.stringify({ provider, image, target, box, ...reply, correct, ms: Math.round(performance.now() - started) }));
  } catch (error) {
    console.log(JSON.stringify({ provider, image, target, box, error: error.message, correct: false, ms: Math.round(performance.now() - started) }));
    if (/login|log in|sign in|not authenticated|not available/i.test(error.message)) break;
  }
}
