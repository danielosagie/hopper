import { swapReady } from '../src/timing.mjs';
import { HttpError } from './errors.mjs';

// Checked-out contexts are never reused. Warm targets have never loaded a URL.
export async function browserPool(browser, maxSessions, extension) {
  const ready = [];
  const warming = new Set();
  const retiring = new Set();
  const maxRetiring = Math.max(16, maxSessions * 2);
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
    maxRetiring,
    async acquire(request, adapter) {
      if (stopped) throw new HttpError(503, 'pool_closed', 'Browser pool is closed.');
      if (occupied >= maxSessions) {
        throw new HttpError(429, 'pool_limit', `maxSessions is ${maxSessions}. ${request.method} ${request.path} requested another browser session for ${request.url}.`,
          { limit: 'maxSessions', value: maxSessions, request });
      }
      occupied++;
      try {
        await swapReady();
        let target;
        if (adapter === 'extension') target = await extension.createTarget();
        else if (adapter === 'navigation' || adapter === 'do') target = await browser.createNavigationTarget({ continuations: adapter === 'do' });
        else {
          // Bound the contexts retained by background captures during sustained load.
          while (retiring.size >= maxRetiring) await Promise.race(retiring).catch(() => {});
          while (!ready.length && warming.size) await Promise.race(warming).catch(() => {});
          target = ready.pop() ?? await browser.createTarget();
        }
        let released = false;
        return {
          target,
          async release(after) {
            if (released) return;
            released = true;
            if (after) {
              const disposal = Promise.resolve().then(() => after()).finally(() => target.close());
              retiring.add(disposal);
              target.retire?.(disposal);
              disposal.finally(() => retiring.delete(disposal)).catch(() => {});
            }
            try {
              if (!after) await target.close();
            } finally {
              occupied--;
              if (!stopped && (adapter === undefined || adapter === 'playwright')) warm().catch(() => {});
            }
          },
        };
      } catch (error) {
        occupied--;
        throw error;
      }
    },
    async close() {
      stopped = true;
      await Promise.allSettled(retiring);
      await browser.close();
      await Promise.allSettled(warming);
    },
  };
}
