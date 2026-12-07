import { hopperEnv } from '../src/env.mjs';
import { execFile } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { HttpError, protectedDestination } from './errors.mjs';
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { cdpTarget } from './cdp-target.mjs';
import { clickOptions, clickFenceSource } from '../src/guard.mjs';
import { codeAdjustment, codeAdjustmentAttribute, continuationLabel } from '../extension/click-policy.js';
import { channelSource } from '../extension/browser-policy.js';
import { installFileProof } from '../src/file-proof.mjs';
import { applicationLink, getSearchUrl, navigationFence, openMenu, readUrl, stepSaveNeed } from '../src/navigation-guard.mjs';
import { accessibility, observeSessions } from '../src/observe.mjs';
import { onNode, trackDispatchWorlds } from '../src/prove.mjs';
import { pause } from '../src/timing.mjs';
import { interactiveBrowser } from './mcp-browser.mjs';
import { benchmarkCommitAllowlist, benchmarkNavigation } from './benchmark-navigation.mjs';

const exec = promisify(execFile);
const downloads = new Map();

async function installChromium(headed) {
  const packagePath = fileURLToPath(import.meta.resolve('playwright/package.json'));
  const command = [join(dirname(packagePath), 'cli.js'), 'install', 'chromium', ...(headed ? [] : ['--only-shell'])];
  if (!downloads.has(headed)) {
    downloads.set(headed, exec(process.execPath, command, { timeout: 240000 }).catch(() => {
      throw new HttpError(503, 'chromium_install', 'Hopper could not download Chromium.');
    }).finally(() => downloads.delete(headed)));
  }
  await downloads.get(headed);
}

export async function launch(args = [], headed = false, timeout) {
  const { chromium } = await import('playwright');
  const executablePath = hopperEnv('HOPPER_CHROMIUM');
  const launch = () => chromium.launch({ headless: !headed, handleSIGINT: false, handleSIGTERM: false, executablePath, timeout,
    args: ['--disable-background-networking', '--dns-prefetch-disable', '--disable-quic',
      '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
      '--disable-features=Prerender2,Prerender2FallbackPrefetchSpecRules,SpeculationRulesPrefetch,Reporting,NetworkErrorLogging,BackForwardCache',
      ...args] });
  try { return await launch(); }
  catch (error) {
    if (!executablePath && /Executable doesn't exist/.test(error.message)) {
      await installChromium(headed);
      try { return await launch(); }
      catch (error) { throw chromiumError(error); }
    }
    throw chromiumError(error);
  }
}

function chromiumError(error) {
  return new HttpError(503, 'chromium_launch', 'Hopper could not launch Chromium.', {
    cause: error,
    ...(hopperEnv('HOPPER_CHROMIUM') && { fix: 'Set HOPPER_CHROMIUM to a working Chromium executable or unset it.' }),
  });
}

// Playwright exposes root CDP sessions. Nested CDP messages carry commands for child targets.
function playwrightCdp(port) {
  let sequence = 0;
  const children = new Map();
  const cdp = {
    send: port.send.bind(port),
    on: port.on.bind(port),
    autoAttach: () => port.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true,
      flatten: false, filter: [{ type: 'iframe' }, { exclude: true }] }),
    children(attach, detach) {
      port.on('Target.attachedToTarget', ({ sessionId, targetInfo }) => {
        const child = new EventEmitter();
        const pending = new Map();
        child.send = (method, params) => new Promise((resolve, reject) => {
          const id = ++sequence;
          pending.set(id, { resolve, reject });
          port.send('Target.sendMessageToTarget', { sessionId, message: JSON.stringify({ id, method, params }) })
            .catch(error => { pending.delete(id); reject(error); });
        });
        const wrapped = playwrightCdp(child);
        children.set(sessionId, { wrapped, pending, child });
        attach(wrapped, targetInfo);
      });
      port.on('Target.receivedMessageFromTarget', ({ sessionId, message }) => {
        const target = children.get(sessionId);
        if (!target) return;
        const { id, method, params, result, error } = JSON.parse(message);
        if (method) target.child.emit(method, params);
        const call = target.pending.get(id);
        target.pending.delete(id);
        if (error) call?.reject(Error(error.message));
        else call?.resolve(result);
      });
      port.on('Target.detachedFromTarget', ({ sessionId }) => {
        const target = children.get(sessionId);
        if (!target) return;
        children.delete(sessionId);
        for (const call of target.pending.values()) call.reject(Error('Browser frame closed'));
        detach(target.wrapped);
      });
    },
  };
  return cdp;
}

export async function playwrightBrowser({ preparePage, network, args, headed = false, recordVideo, startupTimeout, archive, replayReady,
  benchmark, admitEmbeddedRead } = {}) {
  const benchmarkPolicy = benchmark && benchmarkCommitAllowlist(benchmark.origins);
  if (benchmarkPolicy) {
    if (!Number.isInteger(benchmark.proxyPort) || benchmark.proxyPort < 1 || benchmark.proxyPort > 65535 || network || archive) {
      throw Error('Use a dedicated loopback proxy for the benchmark browser.');
    }
    args = [...(args ?? []), '--proxy-server=http://127.0.0.1:' + benchmark.proxyPort, '--proxy-bypass-list=<-loopback>'];
  }
  const browser = await launch(args, headed, startupTimeout);
  const leases = new Set();
  async function openContext(record = false) {
    const egress = await network?.();
    try {
      const context = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: false, proxy: egress?.proxy, recordVideo: record ? recordVideo : undefined });
      let closing;
      const close = () => closing ??= (async () => {
        try { await context.close(); } finally {
          leases.delete(close);
          await egress?.close();
        }
      })();
      if (egress) leases.add(close);
      return { context, egress, close };
    } catch (error) {
      await egress?.close();
      throw error;
    }
  }
  return {
    async close() {
      try { await browser.close(); } finally { await Promise.all([...leases].map(close => close())); }
    },
    async createNavigationTarget({ continuations = false, interactive = false } = {}) {
      const { context, egress, close } = await openContext(true);
      try {
        const continuationKey = continuations ? randomUUID() : undefined;
        if (!benchmarkPolicy) {
          await context.addInitScript(clickFenceSource({ ...clickOptions, continuationKey, plainSteps: continuationLabel.source,
            ...(interactive && { adjustment: codeAdjustment.source, adjustmentAttribute: codeAdjustmentAttribute.source }) }) +
            (continuations ? `(${installFileProof})();` : '') + channelSource(false));
        }
        const page = await context.newPage();
        let socketListener;
        const closeSocket = async socket => {
          try { socketListener?.(socket.url()); }
          finally { await socket.close(); }
        };
        if (interactive && !benchmarkPolicy) await context.routeWebSocket('**/*', closeSocket);
        const root = await context.newCDPSession(page);
        await Promise.all([
          root.send('Page.setPrerenderingAllowed', { isAllowed: false }),
          root.send('Network.setBlockedURLs', { urls: ['ws://*', 'wss://*'] }),
          root.send('Network.setBypassServiceWorker', { bypass: true }),
        ]);
        const sessions = new Map();
        let navigation;
        let allowShoppingPage = interactive;
        let closing;
        async function readNavigation(url) {
          try {
            if (benchmarkPolicy) return await navigation.load(url);
            if (!readUrl(url, undefined, { allowShoppingPage })) throw protectedDestination();
            const ready = archive?.replayOnly && replayReady?.(page).then(() => null, error => error);
            const landing = await navigation.load(url);
            const replayError = await ready;
            if (replayError) throw replayError;
            if (interactive && await page.locator('iframe[src]').count()) {
              await page.waitForLoadState('load', { timeout: 4000 }).catch(() => {});
            }
            if (/(^|\.)greenhouse\.io$/.test(new URL(landing.url).hostname) && continuations &&
                !landing.fixture && landing.status < 400) {
              await page.waitForFunction(() => {
                const input = document.querySelector('input.select__input, input[type=email]');
                return input && Object.keys(input).some(key => key.startsWith('__reactProps$'));
              }, null, { timeout: 2400 }).catch(() => {});
            }
            const parsed = new URL(landing.url);
            if (parsed.hostname === 'jobs.ashbyhq.com' && landing.status < 400) {
              const selector = parsed.pathname.endsWith('/application')
                ? 'main form input:not([type=hidden]),main form textarea'
                : 'main a, main form, [class*="ashby-job-posting"]';
              await page.locator(selector).first()
                .waitFor({ state: 'attached', timeout: 2000 }).catch(() => {});
            }
            if (!landing.fixture && landing.status < 400 &&
                (parsed.hostname === 'apply.workable.com' && applicationLink(parsed) ||
                  parsed.hostname === 'jobs.smartrecruiters.com' && parsed.pathname.startsWith('/oneclick-ui/company/') ||
                  /^\/o\/[^/]+\/c\/new\/?$/.test(parsed.pathname))) {
              await page.locator('input[type=email],input[autocomplete=email],input[type=file]').first()
                .waitFor({ state: 'attached', timeout: 3500 }).catch(() => {});
            }
            if (!landing.fixture && continuations && landing.status < 400 &&
                (parsed.hostname === 'ats.rippling.com' || /^\/o\/[^/]+\/c\/new\/?$/.test(parsed.pathname))) {
              await page.waitForFunction(() => [...document.querySelectorAll('input[type=file]')]
                .some(input => Object.keys(input).some(key => key.startsWith('__reactProps$'))),
              null, { timeout: 3000 }).catch(() => {});
            }
            return landing;
          } finally {
            await navigation.freeze();
          }
        }
        const browser = interactive && interactiveBrowser({ page, root, load: readNavigation, benchmark: benchmarkPolicy,
          visionModel: benchmarkPolicy && benchmark.visionModel,
          watchSockets(notify) {
            socketListener = notify;
            return () => { socketListener = undefined; };
          },
          navigation: { audit: () => navigation.audit(), recordValue: value => navigation.recordValue(value),
            activate: (action, options) => navigation.activate(action, options),
            requireDry: () => navigation.requireDry?.(),
            hasWritten: () => navigation.hasWritten(), isAdmittedFrame: frame => navigation.isAdmittedFrame(frame) } });
        return {
          browser, benchmark: Boolean(benchmarkPolicy),
          async startNavigation(options) {
            allowShoppingPage = options.allowShoppingPage ?? interactive;
            navigation = benchmarkPolicy ? await benchmarkNavigation(context, page, benchmarkPolicy, closeSocket) :
              await navigationFence(context, page, root, { archive, ...options, egress, interactive, admitEmbeddedRead });
            if (benchmarkPolicy && benchmark.fastAnimations === true) {
              await root.send('Animation.enable');
              await root.send('Animation.setPlaybackRate', { playbackRate: 20 });
            }
            await preparePage?.({ page, context, root });
          },
          readNavigation,
          async followNavigation(action, query) {
            if (action.op === 'link') return readNavigation(action.href);
            if (action.op === 'search') return readNavigation(await getSearchUrl(action.node, query));
            await openMenu(action);
            return { url: page.url(), networkMs: 0 };
          },
          async continueStep({ from, to, label, plain, control }) {
            const before = await navigation.audit();
            if (!continuationKey || !before.verified) throw Error('The continuation guard could not be verified');
            if (plain) {
              if (control.frameSlot !== '0:0') throw Error('Select a continuation in the main document');
              const signature = () => JSON.stringify([location.href, [...document.querySelectorAll('button,input,textarea,select,[role=button],[role=combobox]')]
                .filter(el => el.getClientRects().length && !el.matches(':disabled,[type=hidden]'))
                .map(el => [el.localName, el.type, el.name, el.id, el.getAttribute('aria-label'), el.innerText?.trim()])]);
              const initial = await page.evaluate(signature);
              const url = page.url();
              const { advanced, changed } = await navigation.advance(async record => {
                const { advanced, audit } = await onNode(control, function (key) {
                  const advanced = window.__fcAdvance?.(key, this);
                  return { advanced, audit: { ...window.__fcGuard, fixtureCommitClicks: window.commitClicks ?? 0 } };
                }, [continuationKey]);
                record(audit);
                if (!advanced) return { advanced, changed: false };
                await page.waitForFunction(`(${signature})() !== ${JSON.stringify(initial)}`, null, { timeout: 1200 })
                  .then(handle => handle.dispose(), () => {});
                await pause(140);
                return { advanced, changed: await page.evaluate(signature) !== initial };
              });
              const after = await navigation.audit();
              const proof = { changed, guardClicks: after.continuations - before.continuations,
                blockedClicks: after.blockedClicks - before.blockedClicks,
                blockedFormSubmits: after.blockedFormSubmits - before.blockedFormSubmits,
                writeAttempts: after.writeAttempts - before.writeAttempts,
                writesReleased: after.writesReleased - before.writesReleased };
              const postForm = proof.blockedFormSubmits && await onNode(control, function () {
                return this.form?.method === 'post';
              }, [], { isolated: true }).catch(() => false);
              const need = proof.writeAttempts || postForm && proof.blockedFormSubmits ? stepSaveNeed : undefined;
              const verified = after.verified && advanced && proof.guardClicks === 1 && changed && !need && !proof.blockedClicks &&
                !proof.blockedFormSubmits && !proof.writesReleased;
              return { verified, proof, need, ...(url !== page.url() && { url: page.url() }),
                error: verified || need ? undefined : 'The next step did not open safely' };
            }
            const advanced = await page.evaluate(({ from, to, label, key }) => {
              const source = document.getElementById(from);
              const destination = document.getElementById(to);
              const buttons = [...(source?.querySelectorAll('button[data-fc-continue]') ?? [])]
                .filter(button => button.dataset.fcContinue === to && button.innerText.trim() === label &&
                  button.getClientRects().length);
              return buttons.length === 1 && window.__fcContinue?.(key, buttons[0], source, destination);
            }, { from, to, label, key: continuationKey });
            if (advanced) {
              await page.waitForFunction(({ from, to }) => {
                const source = document.getElementById(from);
                const destination = document.getElementById(to);
                return !source?.getClientRects().length && destination?.getClientRects().length > 0;
              }, { from, to }, { timeout: 1000 }).catch(() => {});
              await pause(100);
            }
            const after = await navigation.audit();
            const changed = advanced && await page.evaluate(({ from, to }) =>
              !document.getElementById(from)?.getClientRects().length &&
              document.getElementById(to)?.getClientRects().length > 0, { from, to });
            const proof = { guardClicks: after.continuations - before.continuations,
              blockedClicks: after.blockedClicks - before.blockedClicks,
              blockedFormSubmits: after.blockedFormSubmits - before.blockedFormSubmits,
              networkAttempts: after.frozenAttempts - before.frozenAttempts,
              writesReleased: after.writesReleased - before.writesReleased, changed: Boolean(changed) };
            const verified = after.verified && proof.guardClicks === 1 && !proof.blockedClicks &&
              !proof.blockedFormSubmits && !proof.networkAttempts && !proof.writesReleased && Boolean(changed);
            return { verified, proof, error: verified ? undefined : !advanced ? 'The guard refused this continuation' :
              proof.networkAttempts || proof.blockedFormSubmits || proof.blockedClicks ? 'The continuation attempted a guarded action' :
                'The declared next step did not open safely' };
          },
          async navigationSizes() {
            const [html, ax] = await Promise.all([page.content(),
              page.locator('body').ariaSnapshot({ timeout: 2500 }).catch(() => undefined)]);
            return { html, ax };
          },
          recordValue: value => navigation.recordValue(value),
          recordOptionQuery: query => navigation.recordOptionQuery(query),
          optionReads: () => navigation.optionReads(),
          nativePickerClicks: true,
          navigationAudit: () => navigation.audit(),
          audit: () => navigation.audit(),
          inspectGate: () => Promise.all(page.frames().map(frame => frame.evaluate(() => ({
            title: document.title,
            text: document.body?.innerText.trim().slice(0, 1200) ?? '',
            challenge: Boolean(document.querySelector('#challenge-stage,#challenge-form,iframe[src*="challenges.cloudflare.com"]')),
            password: [...document.querySelectorAll('input[type=password]')].some(el => el.getClientRects().length),
          })).catch(() => ({})))),
          snapshot: listeners => observePlaywright(page, sessions, listeners),
          screenshot: options => page.screenshot({ type: 'jpeg', quality: 42, timeout: 3000, ...options }),
          close: () => closing ??= (async () => {
            try { await navigation?.teardown(); }
            finally { await close(); }
          })(),
        };
      } catch (error) {
        await close();
        throw error;
      }
    },
    async createTarget({ fixture, posting } = {}) {
      const { context, egress, close } = await openContext();
      try {
        await context.routeWebSocket('**/*', socket => socket.close());
        const page = await context.newPage();
        return await cdpTarget(playwrightCdp(await context.newCDPSession(page)), {
          close, egress, fixtureKey: fixture ? randomUUID() : undefined,
          postingKey: posting && !egress ? randomUUID() : undefined,
        });
      } catch (error) {
        await close();
        throw error;
      }
    },
  };
}

async function observePlaywright(page, sessions, withListeners = true) {
  const frames = page.frames();
  for (const frame of frames) {
    if (sessions.has(frame)) continue;
    try {
      const session = await page.context().newCDPSession(frame);
      trackDispatchWorlds(session);
      await session.send('Runtime.enable');
      sessions.set(frame, session);
    }
    catch (error) {
      if (frame === page.mainFrame()) throw error;
    }
  }
  const active = [...new Set(frames.map(frame => sessions.get(frame)).filter(Boolean))];
  return observeSessions(active, withListeners, frames.length);
}

// The historical corpus runner also measures Playwright's accessibility snapshot.
export async function benchmarkTarget(browser, entry) {
  const context = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: false });
  try {
    await context.routeWebSocket('**/*', socket => socket.close());
    const page = await context.newPage();
    const target = await cdpTarget(playwrightCdp(await context.newCDPSession(page)), { close: () => context.close() });
    return {
      async navigate() {
        const url = entry.family === 'workday' ? entry.url.replace(/\/$/, '') + '/apply' : entry.url;
        const response = await target.navigate({ ...entry, url });

        const selector = entry.family === 'workday' ? '[data-automation-id="signInForm"],[data-automation-id="jobPostingHeader"],input[type=password]' :
          entry.id === 'custom-flatpickr' ? '.flatpickr-input' : entry.id === 'custom-select2' ? '.js-example-basic-single' :
          entry.id === 'custom-jqueryui' ? '#datepicker' : 'input:not([type=hidden]):not([type=search]),textarea,[contenteditable=true]';
        if (!entry.fixture) {
          await page.locator(selector).first().waitFor({ state: 'attached', timeout: 5500 }).catch(() => {});
          if (entry.family === 'greenhouse') {
            await page.waitForFunction(() => {
              const field = document.querySelector('input.select__input, input[type=email]');
              return field && Object.keys(field).some(key => key.startsWith('__reactProps$'));
              }, null, { timeout: 2500 }).catch(() => {});
            }
            await pause(250);
          }
          return { url: page.url(), code: response?.status };
      },
      optionReads: target.optionReads,
      nativePickerClicks: true,
      recordValue: target.recordValue,
      recordOptionQuery: target.recordOptionQuery,
      snapshot: target.snapshot,
      inspectGate: () => page.evaluate(() => ({
        title: document.title,
        sample: document.body?.innerText.trim().slice(0, 1200) ?? '',
        challenge: Boolean(document.querySelector('#challenge-stage,#challenge-form,iframe[src*="challenges.cloudflare.com"]')),
        password: [...document.querySelectorAll('input[type=password]')].some(el => el.getBoundingClientRect().height > 0),
      })),
      diagnostics: observed => Promise.all([page.content(),
        page.locator('body').ariaSnapshot({ timeout: 4000 }).catch(() => undefined), accessibility(observed)]),
      audit: target.audit,
      close: target.close,
    };
  } catch (error) {
    await context.close();
    throw error;
  }
}
