import { EventEmitter, once } from 'node:events';

const quietMs = 34;
const tracked = new Set(['document', 'fetch', 'xhr']);

function quietPage({ quietMs, timeoutMs }) {
  return new Promise(resolve => {
    let last = performance.now();
    let frames = 0;
    let frame;
    let mutations = 0;
    const observer = new MutationObserver(records => {
      last = performance.now();
      mutations += records.length;
      frames = 0;
    });
    const animations = () => document.getAnimations().filter(animation =>
      animation.playState === 'running' && Number.isFinite(animation.effect?.getComputedTiming().endTime)).length;
    const done = settled => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      observer.disconnect();
      resolve({ settled, mutations, animations: animations() });
    };
    const tick = () => {
      if (!animations() && ++frames >= 2 && performance.now() - last >= quietMs) done(true);
      else frame = requestAnimationFrame(tick);
    };
    observer.observe(document, { childList: true, subtree: true, characterData: true, attributes: true });
    const timer = setTimeout(() => done(false), timeoutMs);
    frame = requestAnimationFrame(tick);
  });
}

// D2's mutation, animation and network quiet checks. DOM changes are watched
// inside Chromium and request completions wake the Node side without polling.
export function browserSettle(page) {
  const network = new EventEmitter();
  const pending = new Set();
  let revision = 0;
  page.on('request', request => {
    if (tracked.has(request.resourceType())) {
      pending.add(request);
      revision++;
    }
  });
  const finish = request => {
    if (pending.delete(request)) network.emit('changed');
  };
  page.on('requestfinished', finish);
  page.on('requestfailed', finish);

  return async budget => {
    const timeoutMs = Number.isFinite(budget) ? Math.min(2000, Math.max(quietMs, budget)) : 400;
    const end = performance.now() + timeoutMs;
    let last;
    do {
      const remaining = Math.max(1, Math.ceil(end - performance.now()));
      if (pending.size) {
        await once(network, 'changed', { signal: AbortSignal.timeout(remaining) }).catch(() => {});
        continue;
      }
      const before = revision;
      last = await page.evaluate(quietPage, { quietMs, timeoutMs: remaining }).catch(error => {
        if (!/context was destroyed|Cannot find context/i.test(error.message)) throw error;
      });
      if (last?.settled && !pending.size && revision === before) return { ...last, pending: 0 };
    } while (performance.now() < end);
    return { ...last, settled: false, pending: pending.size };
  };
}

export function captureBrowserRequests(context, watchSockets) {
  const rows = new Map();
  const journal = [];
  const cleanUrl = raw => {
    const url = new URL(raw);
    return url.origin + url.pathname;
  };
  const unwatch = watchSockets?.(url => {
    journal.push({ method: 'WEBSOCKET', url: cleanUrl(url), resource: 'websocket', outcome: 'blocked' });
  });
  const request = item => {
    const row = { method: item.method(), url: cleanUrl(item.url()), resource: item.resourceType(), outcome: 'pending' };
    rows.set(item, row);
    journal.push(row);
  };
  const response = value => {
    const row = rows.get(value.request());
    if (row) row.status = value.status();
  };
  const finish = item => {
    const row = rows.get(item);
    if (row) row.outcome = 'response';
  };
  const fail = item => {
    const row = rows.get(item);
    if (row) row.outcome = 'failed';
  };
  context.on('request', request);
  context.on('response', response);
  context.on('requestfinished', finish);
  context.on('requestfailed', fail);
  return () => {
    unwatch?.();
    context.off('request', request);
    context.off('response', response);
    context.off('requestfinished', finish);
    context.off('requestfailed', fail);
    return journal;
  };
}
