import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const read = path => { try { return readFileSync(path, 'utf8'); } catch { return ''; } };
let tickMs;

export function processResources(root) {
  tickMs ??= 1000 / Number(execFileSync('getconf', ['CLK_TCK'], { encoding: 'utf8' }).trim());
  const start = new Map();
  const latest = new Map();
  let peakBytes = 0;
  function sample(baseline) {
    const pids = [root];
    let rss = 0;
    for (const pid of pids) {
      const base = '/proc/' + pid;
      const stat = read(base + '/stat');
      if (!stat) continue;
      const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
      const time = (Number(fields[11]) + Number(fields[12])) * tickMs;
      const key = pid + ':' + fields[19];
      if (baseline) start.set(key, time);
      latest.set(key, time);
      rss += Number(read(base + '/status').match(/^VmRSS:\s+(\d+)/m)?.[1] ?? 0) * 1024;
      for (const child of read(base + '/task/' + pid + '/children').trim().split(/\s+/)) if (child) pids.push(Number(child));
    }
    peakBytes = Math.max(peakBytes, rss);
  }
  sample(true);
  const timer = setInterval(sample, 200, false);
  timer.unref();
  return () => {
    clearInterval(timer);
    sample(false);
    const cpuMs = [...latest].reduce((sum, [key, value]) => sum + Math.max(0, value - (start.get(key) ?? 0)), 0);
    return { cpuMs, peakBytes };
  };
}
