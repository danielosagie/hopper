import { readFile } from 'node:fs/promises';
import { localVision, opusVision } from '../../src/vision-model.mjs';

const [provider, start = '0', stop = '20'] = process.argv.slice(2);
if (!provider) throw Error('Supply a model name');
const old = JSON.parse(await readFile('test/f30/grounding-key.json', 'utf8'));
const added = Number(stop) > 6 ? JSON.parse(await readFile('test/f33/grounding-key.json', 'utf8')) : [];
const key = [...old.map(item => ({ ...item, image: 'research/evidence/f30/' + item.image })), ...added];
const ask = provider === 'opus' ? opusVision : localVision('http://127.0.0.1:49133', { model: provider });
for (let i = Number(start); i < Math.min(Number(stop), key.length); i++) {
  const { image, target, box } = key[i];
  const bytes = await readFile(image);
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  const startTime = performance.now();
  try {
    const result = await ask({ image: bytes, target, width, height, publicRead: true });
    const { x, y } = result;
    const correct = box ? x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3] : x === -1 && y === -1;
    console.log(JSON.stringify({ index: i + 1, provider, image, target, box, ...result, correct, ms: Math.round(performance.now() - startTime) }));
  } catch (error) {
    console.log(JSON.stringify({ index: i + 1, provider, image, target, box, error: error.message, correct: false,
      ms: Math.round(performance.now() - startTime) }));
    if (/login|log in|sign in|not authenticated|fetch failed/i.test(error.message)) break;
  }
}
