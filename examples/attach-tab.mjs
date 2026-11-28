// Read one attached Chromium tab or rehearse attachment on a signed-in fixture.
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connect } from '../cli/runtime.mjs';
import { liveUrl, proved } from './lib/hopper.mjs';

const url = liveUrl();
if (url) {
  const { api } = await connect();
  console.log(proved(await api.see(url, { adapter: 'extension', keepOpen: false })).data.text);
} else {
  const directory = await mkdtemp(join(tmpdir(), 'hopper-attach-example-'));
  const runner = fileURLToPath(new URL('../integrations/extension/check-attach-headed.mjs', import.meta.url));
  try {
    const args = [runner, directory];
    const command = process.env.DISPLAY ? process.execPath : 'xvfb-run';
    const child = spawn(command, process.env.DISPLAY ? args : ['-a', process.execPath, ...args], { stdio: 'inherit' });
    await new Promise((resolve, reject) => {
      child.on('error', reject);
      child.on('exit', code => code === 0 ? resolve() : reject(Error('The attachment rehearsal failed.')));
    });
    console.log(await readFile(join(directory, 'attach-proof.json'), 'utf8'));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
