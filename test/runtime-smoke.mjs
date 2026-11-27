import { execFileSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { launch, run } from '../src/browser.mjs';
import { local, startLocal } from '../src/model.mjs';
import { load, measured } from '../src/timing.mjs';

function gpu() {
  try {
    const executable = process.platform === 'linux' ? '/usr/lib/wsl/lib/nvidia-smi' : 'nvidia-smi';
    const driver = execFileSync(executable, ['--query-gpu=name,memory.used,memory.total', '--format=csv,noheader,nounits'],
      { encoding: 'utf8', timeout: 3500 }).trim().split(', ');
    return { gpu: driver[0], usedMiB: Number(driver[1]), totalMiB: Number(driver[2]), host: load() };
  } catch { return null; }
}

const before = gpu();
const runtime = await startLocal();
let result;
let active;
let browser;
let shutdown;
try {
  if (runtime.timing.error) throw Error(runtime.timing.error);
  active = gpu();
  browser = await launch();
  const entry = { id: 'local-runtime-smoke', family: 'lever', fixture: 'inline', url: 'https://fixture.invalid/local-runtime-smoke',
    html: '<form><label>Full name <input name="name" required></label><label>Email <input name="email" type="email" required></label>' +
      '<label>Resume <input type="file" accept="application/pdf" required onchange="this.nextElementSibling.textContent=this.files[0].name"><span></span></label>' +
      '<label>Describe your experience with widgets <textarea required></textarea></label><button>Submit</button></form>' };
  result = await run(browser, entry, { full: 'Anorha Test', email: 'anorha.test@example.com', resume: 'anorha-test.pdf' }, {
    mode: 'local', reserveLoad: async () => {}, tokenizer: { encode: value => value.split(/\s+/) },
    ask: (input, allowed) => local(input, runtime.url, allowed),
  });
  delete result.tokens;
} finally {
  if (browser) await browser.close();
  shutdown = await measured(runtime.stop);
  const receipt = { before, active, after: gpu(), modelLoad: runtime.timing, shutdown: shutdown.timing,
    shutdownError: shutdown.error, run: result };
  await writeFile('evidence/f2/local-runtime-smoke.json', JSON.stringify(receipt, null, 2) + '\n');
}
console.log(result?.result, result?.safety.verified);
if (!result?.result.suppliedComplete || !result?.safety.verified) process.exitCode = 1;
