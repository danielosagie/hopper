import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const root = 'F:/anorha-fc';
const fc = join(root, 'fc');
const port = '17934';
const token = randomUUID();
const env = {
  SystemRoot: process.env.SystemRoot,
  WINDIR: process.env.WINDIR,
  USERPROFILE: join(root, 'runs/f29-learn-1/cli-profile'),
  APPDATA: join(root, 'runs/f29-learn-1/cli-profile/AppData/Roaming'),
  LOCALAPPDATA: join(root, 'runs/f29-learn-1/cli-profile/AppData/Local'),
  Path: 'F:\\anorha-fc\\node-v22.23.5-win-x64;C:\\Program Files\\Git\\cmd;C:\\Windows\\System32;C:\\Windows',
  TEMP: join(root, 'tmp'),
  TMP: join(root, 'tmp'),
  PLAYWRIGHT_BROWSERS_PATH: join(root, 'browsers'),
  ANORHA_FC_ROOT: fc,
  ANORHA_FC_FIXTURES: join(root, process.argv[2] ?? 'fixtures-c8.json'),
  ANORHA_FC_PORT: port,
  ANORHA_FC_TOKEN: token,
};
const child = spawn(process.execPath, ['integrations/tray/start-learner.mjs'], {
  cwd: fc, env, stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true,
});
const exited = once(child, 'exit');
try {
  const lines = createInterface({ input: child.stdout });
  for await (const line of lines) {
    const status = JSON.parse(line);
    console.log(JSON.stringify(status));
    if (status.type !== 'fc-learner-ready') continue;
    const [manifest, params, verifyParams] = await Promise.all([
      'tray/platforms/facebook_marketplace/manifest.json', 'shirt.json', 'boots.json',
    ].map(path => readFile(join(root, path), 'utf8').then(JSON.parse)));
    const response = await fetch(`http://127.0.0.1:${port}/compile`, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ manifest, params, verifyParams, entryUrl: 'https://www.facebook.com/marketplace/create/item' }),
      signal: AbortSignal.timeout(110_000),
    });
    const { task, ...result } = await response.json();
    console.log(JSON.stringify(result));
    if (!task || result.offline !== 'passed' || result.modelCalls !== 0 || result.offlineItems?.length !== 2
      || !result.offlineItems.every(item => item.matched === 7 && item.fields === 7 && item.commitClicks === 0))
      process.exitCode = 1;
    break;
  }
} finally {
  child.kill();
  await exited;
}
