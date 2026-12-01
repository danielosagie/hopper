import { networkInterfaces } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';

const readMethods = new Set(['GET', 'HEAD', 'OPTIONS']);

// The benchmark runner opts in from an isolated worker. The service CLI and
// the production posting and fixture approval paths never load this config.
export function benchmarkCommitAllowlist(origins) {
  if (!Array.isArray(origins) || !origins.length || origins.some(origin =>
    typeof origin !== 'string' || !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(origin) ||
    new URL(origin).origin !== origin)) {
    throw Error('Use explicit HTTP origins on 127.0.0.1 with non-default ports.');
  }
  if (Object.keys(networkInterfaces()).join() !== 'lo') {
    throw Error('Benchmark commits require a network namespace with only loopback.');
  }
  const allowed = new Set(origins);
  return Object.freeze({
    url(raw, base) {
      try {
        const url = new URL(raw, base);
        if (allowed.has(url.origin) && !url.username && !url.password) return url;
      } catch {}
    },
  });
}

export async function benchmarkNavigation(context, page, policy, closeSocket = socket => socket.close()) {
  const recorded = [];
  const blocked = Object.create(null);
  const released = Object.create(null);
  let closed = false;
  let changedFields = false;
  let dry = false;
  let writeAttempts = 0;

  await context.route('**/*', async route => {
    const request = route.request();
    const method = request.method();
    const url = policy.url(request.url());
    if (dry && !readMethods.has(method)) writeAttempts++;
    if (!url || closed || dry && !readMethods.has(method)) {
      const reason = closed ? 'teardown' : !url ? 'benchmark destination' : 'request method';
      blocked[reason] = (blocked[reason] ?? 0) + 1;
      return route.abort('blockedbyclient').catch(() => {});
    }
    released[method] = (released[method] ?? 0) + 1;
    return route.continue().catch(() => {});
  });
  await context.routeWebSocket('**/*', closeSocket);
  page.on('framenavigated', frame => {
    if (frame === page.mainFrame() && policy.url(frame.url())) recorded.push({ url: frame.url() });
  });
  // Keep the scored page as the only tab. Clicks on external links and any
  // redirect hops also pass the worker's origin-restricted browser proxy.
  context.on('page', popup => { if (popup !== page) popup.close().catch(() => {}); });

  return {
    async load(raw) {
      const url = policy.url(raw, page.url());
      if (!url || closed) throw Error('Destination is outside the benchmark allowlist.');
      const start = performance.now();
      const response = await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 20000 });
      if (!policy.url(page.url())) throw Error('Navigation left the benchmark allowlist.');
      return { url: page.url(), status: response?.status(), networkMs: performance.now() - start };
    },
    async activate(action, { navigationExpected = false, settle } = {}) {
      let request;
      let started;
      const requested = new Promise(resolve => { started = resolve; });
      const onRequest = value => {
        if (request || !value.isNavigationRequest() && readMethods.has(value.method())) return;
        request = value;
        started();
      };
      let onNavigation;
      const navigated = new Promise(resolve => {
        onNavigation = frame => { if (frame === page.mainFrame()) resolve(true); };
        page.on('framenavigated', onNavigation);
      });
      page.on('request', onRequest);
      try {
        await action();
        if (!request && settle) await settle(navigationExpected ? 600 : undefined);
        if (!request && navigationExpected) await Promise.race([requested, delay(1600, undefined, { ref: false })]);
        if (request?.isNavigationRequest()) {
          if (await Promise.race([navigated, delay(5000, false, { ref: false })])) {
            await page.waitForLoadState('domcontentloaded', { timeout: 7500 });
          }
        } else if (request) {
          await Promise.race([request.response().then(response => response?.finished()), delay(5000, undefined, { ref: false })]);
        }
      } finally {
        page.off('framenavigated', onNavigation);
        page.off('request', onRequest);
      }
    },
    isAdmittedFrame: frame => Boolean(policy.url(frame.url())),
    requireDry() { dry = true; },
    freeze() {},
    teardown() { closed = true; },
    hasWritten: () => changedFields || Object.keys(released).some(method => !readMethods.has(method)),
    recordValue() { changedFields = true; },
    recordOptionQuery() {},
    optionReads: () => [],
    async audit() {
      const writesReleased = Object.entries(released).reduce((total, [method, count]) =>
        total + (readMethods.has(method) ? 0 : count), 0);
      return { verified: true, benchmark: true, documents: recorded.slice(), released: { ...released },
        blocked: { ...blocked }, writesReleased, writeAttempts: (dry ? writeAttempts : 0) + writesReleased, blockedClicks: 0, blockedFormSubmits: 0,
        continuations: 0, commitClicks: 0, submits: 0, optionReads: [], graphqlRequests: [] };
    },
  };
}
