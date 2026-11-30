import { settleMotion } from '../../src/motion.mjs';

const calibration = { quietMs: 34, timeoutMs: 10_000 };
const dispatchTimeoutMs = 5_000;

// The saved form's controls are DOM elements. Use their layout as the visual
// fingerprint in arm B, alongside mutations, animations and pending requests.
export async function fixturePicker(page, signal, onStage) {
  const monitor = await page.evaluateHandle(() => {
    let changed = performance.now();
    let count = 0;
    new MutationObserver(records => {
      changed = performance.now();
      count += records.length;
    }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
    return {
      async frame() {
        await new Promise(resolve => {
          const frame = requestAnimationFrame(() => { clearTimeout(timer); resolve(); });
          // Background or throttled windows can skip animation callbacks.
          const timer = setTimeout(() => { cancelAnimationFrame(frame); resolve(); }, 100);
        });
      },
      mutations: () => ({ count, quietMs: performance.now() - changed }),
      animations: () => document.getAnimations().filter(animation => animation.pending || animation.playState === 'running').length,
    };
  });
  const requests = new Set();
  page.on('request', request => requests.add(request));
  page.on('requestfinished', request => requests.delete(request));
  page.on('requestfailed', request => requests.delete(request));
  const read = key => monitor.evaluate((state, method) => state[method](), key);

  async function settle(locator, label) {
    onStage('settle ' + label);
    const result = await settleMotion({
      frame: () => read('frame'),
      mutations: () => read('mutations'),
      animations: () => read('animations'),
      pending: () => requests.size,
      pixels: () => locator.evaluateAll(elements => {
        if (elements.length !== 1) return;
        const [target] = elements;
        const { x, y, width, height } = target.getBoundingClientRect();
        if (width > 0 && height > 0 && target.checkVisibility({ visibilityProperty: true })
            && !target.matches(':disabled') && !target.closest('[aria-disabled="true"]')) {
          return JSON.stringify([x, y, width, height, target.outerHTML]);
        }
      }),
    }, calibration, signal);
    if (!result.ok) {
      throw new Error(`FC_PICKER_SETTLE_TIMEOUT: ${label} exceeded ${calibration.timeoutMs} ms ` +
        `(DOM quiet ${Math.round(result.seen.dom.quietMs)} ms, ${result.seen.animations} animations, ${result.seen.network} requests).`);
    }
  }

  async function dispatch(locator, label) {
    signal?.throwIfAborted();
    onStage('dispatch ' + label);
    // Dispatch the captured menu handler once. Playwright's pointer action
    // would repeat the frame and hit-test waits we just completed.
    await locator.dispatchEvent('click', {}, { timeout: dispatchTimeoutMs }).catch(error => {
      if (error.name === 'TimeoutError') {
        throw new Error(`FC_PICKER_DISPATCH_TIMEOUT: ${label} exceeded ${dispatchTimeoutMs} ms.`, { cause: error });
      }
      throw error;
    });
  }

  return { settle, dispatch, async click(locator, label) { await settle(locator, label); await dispatch(locator, label); } };
}
