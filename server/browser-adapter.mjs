import { launch } from '../src/browser.mjs';
import { observe } from '../src/observe.mjs';
import { fence, installClickFence } from '../src/guard.mjs';
import { installFileProof } from '../src/file-proof.mjs';
import { getSearchUrl, navigationFence, openMenu } from '../src/navigation-guard.mjs';
import { pause } from '../src/timing.mjs';

// A checkout owns one clean browser target. The compiler consumes snapshots with
// per-node CDP send handles. The transport owns navigation, fencing and capture.
export async function playwrightBrowser() {
  const browser = await launch();
  return {
    close: () => browser.close(),
    async createTarget() {
      const context = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: false });
      try {
        await context.addInitScript(installClickFence);
        await context.addInitScript(installFileProof);
        const page = await context.newPage();
        const sessions = new Map();
        let network;
        let navigation;
        async function readNavigation(url) {
          try {
            const landing = await navigation.load(url);
            if (new URL(landing.url).hostname === 'jobs.ashbyhq.com' && landing.status < 400) {
              await page.locator('main a, main form, [class*="ashby-job-posting"]').first()
                .waitFor({ state: 'attached', timeout: 2000 }).catch(() => {});
            }
            return landing;
          } finally {
            navigation.freeze();
          }
        }
        return {
          async navigate(entry) {
            network = await fence(context, entry);
            try {
              const response = await page.goto(entry.url, {
                waitUntil: entry.html ? 'load' : 'domcontentloaded', timeout: 14000,
              });
              if (!entry.html) {
                const control = page.locator('input:not([type=hidden]):not([type=search]),textarea,[contenteditable=true]');
                await control.first().waitFor({ state: 'attached', timeout: 5500 }).catch(() => {});
                await pause(250);
              }
              return { url: page.url(), status: response?.status() };
            } finally {
              network.freeze();
            }
          },
          async startNavigation(options) {
            navigation = await navigationFence(context, page, options);
          },
          readNavigation,
          async followNavigation(action, query) {
            if (action.op === 'link') return readNavigation(action.href);
            if (action.op === 'search') return readNavigation(await getSearchUrl(action.node, query));
            await openMenu(action);
            return { url: page.url(), networkMs: 0 };
          },
          async navigationSizes() {
            const [html, ax] = await Promise.all([page.content(),
              page.locator('body').ariaSnapshot({ timeout: 2500 }).catch(() => undefined)]);
            return { html, ax };
          },
          navigationAudit: () => navigation.audit(),
          get optionReads() { return network?.reads; },
          snapshot: listeners => observe(page, sessions, listeners),
          screenshot: () => page.screenshot({ timeout: 4000 }),
          async inspectGate() {
            const frames = await Promise.all(page.frames().map(frame => frame.evaluate(() => ({
              title: document.title,
              text: document.body?.innerText.trim().slice(0, 1200) ?? '',
              challenge: Boolean(document.querySelector('#challenge-stage,#challenge-form')),
              password: [...document.querySelectorAll('input[type=password]')].some(el => el.getClientRects().length),
            })).catch(() => ({}))));
            return frames;
          },
          async audit() {
            if (!network) return { verified: false };
            const frames = await Promise.all(page.frames().map(frame => frame.evaluate(() => ({
              ...window.__fcGuard, fixtureCommitClicks: window.commitClicks ?? null,
            })).catch(() => ({ unreadable: true }))));
            const commitClicks = frames.reduce((sum, frame) => sum + (frame.commitClicks ?? 0) +
              (frame.fixtureCommitClicks ?? 0), 0);
            const blockedFormSubmits = frames.reduce((sum, frame) => sum + (frame.submits ?? 0), 0);
            const result = network.result();
            const submits = commitClicks + result.submitEndpointRequests;
            const verified = frames.every(frame => typeof frame.commitClicks === 'number') &&
              submits === 0 && result.writesReleased === 0 && result.frozenRequestsReleased === 0;
            return { ...result, frames, commitClicks, blockedFormSubmits, submits, verified };
          },
          close: () => context.close(),
        };
      } catch (error) {
        await context.close();
        throw error;
      }
    },
  };
}
