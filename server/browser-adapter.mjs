import { launch } from '../src/browser.mjs';
import { observe } from '../src/observe.mjs';
import { fence, installClickFence } from '../src/guard.mjs';
import { installFileProof } from '../src/file-proof.mjs';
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
