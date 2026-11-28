import { addAbortListener } from 'node:events';
import { swapReady } from '../src/timing.mjs';
import { HttpError } from './errors.mjs';

// Checked-out contexts are never reused. Warm targets have never loaded a URL.
export async function browserPool(browser, maxSessions, extension) {
  const ready = [];
  const warming = new Set();
  let occupied = 0;
  let stopped = false;

  function warm() {
    const pending = browser.createTarget().then(async target => {
      if (stopped) await target.close();
      else ready.push(target);
    });
    warming.add(pending);
    pending.finally(() => warming.delete(pending)).catch(() => {});
    return pending;
  }

  try {
    await Promise.all(Array.from({ length: maxSessions }, warm));
  } catch (error) {
    stopped = true;
    await browser.close();
    throw error;
  }

  return {
    async acquire(request, adapter, { fixture, posting, signal } = {}) {
      signal?.throwIfAborted();
      if (stopped) throw new HttpError(503, 'pool_closed', 'Browser pool is closed.');
      if (occupied >= maxSessions) {
        throw new HttpError(429, 'pool_limit', `maxSessions is ${maxSessions}. ${request.method} ${request.path} requested another browser session for ${request.url}.`,
          { limit: 'maxSessions', value: maxSessions, request });
      }
      occupied++;
      try {
        await swapReady(signal);
        let target;
        if (adapter === 'extension') target = await extension.createTarget({ fixture, url: request.url });
        else if (fixture || posting) target = await browser.createTarget({ fixture, posting });
        else if (['navigation', 'do', 'interactive'].includes(adapter)) {
          target = await browser.createNavigationTarget({ continuations: adapter !== 'navigation', interactive: adapter === 'interactive' });
        }
        else {
          while (!ready.length && warming.size) await Promise.race(warming).catch(() => {});
          target = ready.pop() ?? await browser.createTarget();
        }
        let released;
        let abort;
        const release = () => released ??= (async () => {
          abort?.[Symbol.dispose]();
          try {
            await target.close();
          } finally {
            occupied--;
            if (!stopped && !fixture && !posting && (adapter === undefined || adapter === 'playwright' || adapter === 'hosted')) warm().catch(() => {});
          }
        })();
        if (signal) abort = addAbortListener(signal, () => release().catch(() => {}));
        return { target, release };
      } catch (error) {
        occupied--;
        throw error;
      }
    },
    async close() {
      stopped = true;
      await browser.close();
      await Promise.allSettled(warming);
    },
  };
}
