import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';

const [root, fifo] = process.argv.slice(2);
const port = '17935';
const token = randomUUID();
const child = spawn(process.execPath, [join(root, 'integrations/tray/start-learner.mjs')], {
  cwd: root, stdio: ['ignore', 'pipe', 'inherit'],
  env: {
    ...process.env, ANORHA_FC_ROOT: root, ANORHA_FC_FIXTURES: fifo, ANORHA_FC_PORT: port, ANORHA_FC_TOKEN: token,
  },
});
const exit = once(child, 'exit');
const response = authorization => fetch(`http://127.0.0.1:${port}/compile`, {
  method: 'POST', headers: { authorization: `Bearer ${authorization}` },
  body: '{', signal: AbortSignal.timeout(3000),
});
try {
  const lines = createInterface({ input: child.stdout });
  const [waitForListening] = await once(lines, 'line');
  const listening = JSON.parse(waitForListening);
  assert.equal(listening.type, 'fc-learner-listening');
  const unauthorized = (await response(randomUUID())).status;
  const beforeWarm = (await response(token)).status;
  assert.equal(unauthorized, 403);
  assert.equal(beforeWarm, 503);
  const next = once(lines, 'line');
  await writeFile(fifo, '{}');
  const [waitForWarm] = await next;
  const warm = JSON.parse(waitForWarm);
  assert.equal(warm.type, 'fc-learner-ready');
  const afterWarm = (await response(token)).status;
  assert.equal(afterWarm, 400);
  console.log(JSON.stringify({ listening, warm, unauthorized, beforeWarm, afterWarm }));
} finally {
  child.kill('SIGTERM');
  const [code] = await exit;
  assert.equal(code, 0);
}
