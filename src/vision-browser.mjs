import { chromium } from 'playwright';
import { setTimeout as wait } from 'node:timers/promises';
import { blockedControl, readUrl } from './navigation-guard.mjs';
import { robotsAdmission } from './robots.mjs';
import { swapReady } from './timing.mjs';

const gateText = /verify (?:that )?you are human|our systems have detected unusual traffic|checking your browser|just a moment|robot check|pardon our interruption|before you continue to google/i;
const gateUrl = /(^|[./-])(?:accounts|consent|recaptcha|captcha|challenges|login)\b|\/sorry\//i;

function publicUrl(raw) {
  const url = readUrl(raw);
  return url?.protocol === 'https:' && /\.[a-z]{2,}\.?$/i.test(url.hostname) &&
    !/\.(?:local|localhost|internal|test|invalid|example)\.?$/i.test(url.hostname);
}

// A separate browser has no form session, profile data, extension or approval path.
export async function visionBrowser({ headed = false, viewport = { width: 1200, height: 780 }, videoDir,
  record, paceMs = 2500, executablePath, offline, allowCloudScreenshots = false,
  admit = robotsAdmission({ record: policy => record?.({ policy }) }) } = {}) {
  await swapReady();
  const browser = await chromium.launch({ headless: !headed, executablePath, timeout: 25000,
    ...(headed ? { env: { ...process.env, DISPLAY: process.env.DISPLAY || ':0' } } : {}),
    args: headed ? ['--ozone-platform=x11', '--window-size=1220,900'] : [] });
  const counts = { documents: [], denied: {}, released: {}, writesReleased: 0 };
  const contexts = new Set();
  const last = new Map();

  async function tab({ cursor = Boolean(videoDir), downloadOnly = false } = {}) {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 1, serviceWorkers: 'block',
      acceptDownloads: true, ...(videoDir ? { recordVideo: { dir: videoDir, size: viewport } } : {}) });
    contexts.add(context);
    try {
      const page = await context.newPage();
      const cdp = await context.newCDPSession(page);
      const video = page.video();
      let expected, redirect, gate, closing;
      const deny = async (route, reason) => {
        counts.denied[reason] = (counts.denied[reason] ?? 0) + 1;
        await route.abort('blockedbyclient').catch(() => {});
      };
      await context.routeWebSocket('**/*', socket => socket.close());
      context.on('page', other => { if (other !== page) other.close().catch(() => {}); });
      await context.addInitScript(({ mark, downloadOnly }) => {
        const stop = event => { event.preventDefault(); event.stopImmediatePropagation(); };
        addEventListener('submit', stop, true);
        for (const name of ['submit', 'requestSubmit']) {
          Object.defineProperty(HTMLFormElement.prototype, name, { value() {} });
        }
        if (downloadOnly) {
          for (const name of ['showOpenFilePicker', 'showSaveFilePicker', 'showDirectoryPicker']) delete window[name];
        }
        if (!mark) return;
        let dot;
        addEventListener('pointermove', e => {
          if (!dot) {
            dot = document.createElement('div');
            dot.dataset.fcCursor = '';
            dot.style.cssText = 'position:fixed;top:0;left:0;z-index:2147483647;pointer-events:none;' +
              'width:19px;height:19px;border:2px solid white;box-shadow:0 0 2px 2px #161a23;' +
              'background:#ffab39aa;border-radius:50%;';
            document.documentElement.append(dot);
          }
          dot.style.transform = 'translate(' + (e.clientX - 11) + 'px,' + (e.clientY - 11) + 'px)';
        }, true);
      }, { mark: cursor, downloadOnly });
      await context.route('**/*', async route => {
        const request = route.request();
        if (closing || gate) return deny(route, 'stopped');
        if (request.method() !== 'GET' || request.postData()) {
          const url = new URL(request.url());
          await record?.({ url: url.origin + url.pathname, allowed: false, method: request.method() });
          return deny(route, 'method');
        }
        const main = request.isNavigationRequest() && request.frame() === page.mainFrame();
        if (request.isNavigationRequest() && (!main || request.url() !== expected)) {
          if (gateUrl.test(request.url())) gate = 'Account or human verification navigation';
          let reason = 'unsolicited document';
          if (!offline && main && !gate && publicUrl(request.url())) {
            try { await admit(request.url()); }
            catch (error) { reason = error.message; }
          }
          await record?.({ url: request.url(), allowed: false, error: reason });
          return deny(route, reason === 'unsolicited document' ? reason : 'robots');
        }
        let url = request.url();
        if (offline) {
          const body = offline.get(url);
          if (body === undefined) return deny(route, 'offline');
          if (main) counts.documents.push({ url, status: 200 });
          return route.fulfill({ contentType: 'text/html', body });
        }
        try {
          for (let hop = 0; hop < 5; hop++) {
            if (gateUrl.test(url)) {
              if (main) gate = 'Account or human verification navigation';
              return deny(route, 'account or human verification');
            }
            if (!publicUrl(url)) {
              await record?.({ url, allowed: false, error: 'protected URL' });
              return deny(route, 'protected URL');
            }
            await admit(url);
            if (closing || gate) return deny(route, 'stopped');
            if (main) {
              await swapReady();
              const origin = new URL(url).origin;
              const next = Math.max(Date.now(), (last.get(origin) ?? 0) + paceMs);
              last.set(origin, next);
              await wait(next - Date.now());
              await record?.({ url, allowed: true });
            }
            const document = main ? { url, time: new Date().toISOString() } : undefined;
            if (document) counts.documents.push(document);
            counts.released.GET = (counts.released.GET ?? 0) + 1;
            const response = await route.fetch({ url, maxRedirects: 0, timeout: 14000 });
            try {
              const status = response.status();
              if (document) document.status = status;
              const location = response.headers().location;
              if (status >= 300 && status < 400 && location) {
                url = new URL(location, url).href.split('#')[0];
                if (!main) continue;
                redirect = url;
                return await route.fulfill({ status: 200, body: '' });
              }
              if (/\battachment\b/i.test(response.headers()['content-disposition'] ?? '')) return deny(route, 'remote download');
              return await route.fulfill({ response });
            } finally { await response.dispose(); }
          }
          return deny(route, 'redirect limit');
        } catch (error) {
          if (main || /robots\.txt/.test(error.message)) await record?.({ url, allowed: false, error: error.message });
          return deny(route, /robots\.txt/.test(error.message) ? 'robots' : 'request failed');
        }
      });
      async function healthy() {
        await swapReady();
        if (!gate && page.url() !== 'about:blank') {
          const signals = await page.evaluate(() => ({
            title: document.title, text: (document.body?.innerText ?? '').slice(0, 3500),
            password: [...document.querySelectorAll('input[type=password]')].some(el => el.getBoundingClientRect().width > 0),
            challenge: [...document.querySelectorAll('iframe')].some(el => /captcha|turnstile/i.test(el.src) &&
              el.getBoundingClientRect().width > 30 && el.getBoundingClientRect().height > 30),
          }));
          if (signals.password || signals.challenge || gateText.test(signals.title + '\n' + signals.text)) {
            gate = signals.password ? 'Account gate' : 'Human verification or consent gate';
          }
        }
        if (gate) throw Error(gate);
      }

      async function open(raw) {
        await healthy();
        let destination = new URL(raw);
        for (let hop = 0; hop < 5; hop++) {
          if (gateUrl.test(destination.href)) throw Error(gate = 'Account or human verification navigation');
          if (!offline) {
            if (!publicUrl(destination.href)) throw Error('Public HTTPS URL required');
            await admit(destination.href);
          }
          expected = destination.href.split('#')[0];
          redirect = undefined;
          let response;
          try { response = await page.goto(destination.href, { waitUntil: 'domcontentloaded', timeout: 22000 }); }
          finally { expected = undefined; if (gate) throw Error(gate); }
          if (!redirect) {
            await healthy();
            if (response?.status() >= 400) throw Error('HTTP ' + response.status());
            if (page.url().startsWith('chrome-error:')) throw Error('Chromium could not render the document');
            return page.url();
          }
          destination = new URL(redirect);
        }
        throw Error('Document redirect limit');
      }

      async function checkPoint(x, y) {
        await healthy();
        if (!(x >= 0 && x < viewport.width && y >= 0 && y < viewport.height)) throw Error('Point outside the viewport');
        const nodes = await page.evaluate(({ x, y }) => {
          const result = [];
          for (let el = document.elementFromPoint(x, y); el && el !== document.body; el = el.parentElement || el.getRootNode().host) {
            if (!el.matches('form, input, button, [role=button], [role=menuitem], a, iframe, [contenteditable]')) continue;
            result.push({ tag: el.localName, form: Boolean(el.form || el.closest('form')),
              label: el.getAttribute('aria-label') || (el.innerText ?? '').trim().slice(0, 160) || el.title,
              attrs: Object.fromEntries([...el.attributes].map(a => [a.name, a.value])) });
          }
          return result;
        }, { x, y });
        if (nodes.some(({ tag, form, label, attrs }) => form || tag === 'iframe' ||
            (attrs.href && !attrs.href.startsWith('#') && !attrs.href.startsWith('blob:') && !readUrl(attrs.href, page.url())) ||
            blockedControl(label, attrs) && !/^(?:save as png|export image|download png|save to disk)$/i.test(label))) {
          throw Error('Protected control at the requested point');
        }
      }

      return { page, cdp, viewport, open, healthy, checkPoint, video, publicRead: !offline && allowCloudScreenshots, cursor,
        async close() {
          closing = true;
          await context.close();
          contexts.delete(context);
        } };
    } catch (error) {
      await context.close();
      contexts.delete(context);
      throw error;
    }
  }
  return { tab, counts, async close() {
    await Promise.allSettled([...contexts].map(context => context.close()));
    await browser.close();
  } };
}
