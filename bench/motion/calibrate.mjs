import { browserWorker } from './ports.mjs';

const percentile = (values, fraction) => values.slice().sort((a, b) => a - b)[Math.max(0, Math.ceil(values.length * fraction) - 1)];
export const distribution = values => values.length ? {
  count: values.length, p50: +percentile(values, .5).toFixed(2), p95: +percentile(values, .95).toFixed(2),
  max: +Math.max(...values).toFixed(2),
} : null;

export async function calibrate(seed) {
  const worker = browserWorker();
  const samples = Object.fromEntries(['frameInterval', 'frame', 'dom', 'animations', 'network', 'pixels', 'lastBusy'].map(key => [key, []]));
  let pendingSampled = false;
  let animationSampled = false;
  try {
    await worker.ready;
    const request = worker.request;
    async function sample(key, method, value) {
      const t = performance.now();
      const result = await request(method, value);
      samples[key].push(performance.now() - t);
      return result;
    }
    for (const [task, label] of [['dev-project-list', 'Load projects'], ['dev-preferences', 'Preferences'], ['dev-delete-sheet', 'Remove sheet']]) {
      await request('open', { task, seed, mode: 'A' });
      try {
        samples.frameInterval.push(...await request('cadence', 24));
        for (let i = 0; i < 20; i++) {
          await sample('frame', 'frame');
          const dom = await sample('dom', 'mutations');
          await sample('animations', 'animations');
          await sample('network', 'pending');
          await sample('pixels', 'pixels', dom.region);
        }
        const point = await request('point', label);
        await request('beginAction', label);
        const began = performance.now();
        await request('input', { op: 'click', target: point });
        let lastBusy = 0;
        let wasBusy = false;
        while (performance.now() - began < 1400) {
          await request('frame');
          const dom = await request('mutations');
          const animations = await request('animations');
          const network = await request('pending');
          pendingSampled ||= network > 0;
          animationSampled ||= animations > 0;
          if (network || animations || dom.quietMs < percentile(samples.frameInterval, .95)) {
            lastBusy = performance.now() - began;
            wasBusy = true;
          } else if (wasBusy && performance.now() - began - lastBusy > 180) break;
        }
        if (wasBusy) samples.lastBusy.push(lastBusy);
      } finally {
        await request('close');
      }
    }
    if (!pendingSampled || !animationSampled || !samples.frameInterval.length || !samples.lastBusy.length) {
      throw Error('Calibration must observe frame cadence, a delayed fetch and running animations.');
    }
    const quietMs = Math.ceil(2 * percentile(samples.frameInterval, .95));
    const timeoutMs = Math.ceil(Math.max(...samples.lastBusy) + 2 * percentile(samples.pixels, .95) + 3 * quietMs);
    return { seed, quietMs, timeoutMs, samples: Object.fromEntries(Object.entries(samples).map(([name, values]) => [name, distribution(values)])) };
  } finally {
    await worker.close();
  }
}
