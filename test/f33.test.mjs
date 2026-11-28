import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isEarthRenderer, navigationFence } from '../src/navigation-guard.mjs';
import { robotsAdmission } from '../src/robots.mjs';
import { parseGrounding } from '../src/vision-model.mjs';

test('documents and bulk fetches check robots while browser resources still load', async () => {
  const base = 'https://maps.example';
  const requested = [];
  const admit = robotsAdmission({ read: async url => {
    requested.push(url);
    return new Response('User-agent: *\nDisallow: /static\nDisallow: /tiles\nDisallow: /data\n');
  } });
  let intercept;
  const main = {};
  const context = { route: async (_pattern, callback) => { intercept = callback; } };
  const page = { mainFrame: () => main, frames: () => [], url: () => 'about:blank',
    goto: async url => { await intercept(route(url, 'document')); return { status: () => 200 }; } };
  const nav = await navigationFence(context, page, {}, { admit });
  const released = [];
  const blocked = [];
  function route(url, type, method = 'GET') {
    const request = {
      url: () => url, frame: () => main, method: () => method, resourceType: () => type,
      headers: () => ({}), postData: () => method === 'POST' ? 'write' : undefined,
      allHeaders: async () => ({ 'sec-fetch-mode': 'navigate' }),
      isNavigationRequest: () => type === 'document',
    };
    return { request: () => request, abort: async () => blocked.push(url), fulfill: async () => {},
      fetch: async options => {
        assert.deepEqual(options.headers, type === 'document' ?
          { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' } : undefined);
        released.push(url);
        const redirect = url.endsWith('/redirect');
        return { status: () => redirect ? 302 : 200, headers: () => redirect ? { location: '/static/landing' } : {}, dispose: async () => {} };
      } };
  }

  await nav.load(base + '/');
  for (const [path, type] of [['/static/app.js', 'script'], ['/static/app.css', 'stylesheet'],
    ['/tiles/1.png', 'image'], ['/data/read', 'xhr']]) {
    await intercept(route(base + path, type));
  }
  await assert.rejects(nav.load(base + '/static/manual'), /robots.txt disallows/);
  await assert.rejects(nav.load(base + '/redirect'), /robots.txt disallows/);
  await assert.rejects(admit(base + '/data/bulk'), /robots.txt disallows/);
  await intercept(route(base + '/unsolicited', 'document'));
  await intercept(route(base + '/data/write', 'xhr', 'POST'));
  nav.freeze();
  await intercept(route(base + '/data/late', 'xhr'));

  assert.deepEqual(requested, [base + '/robots.txt']);
  assert.deepEqual(released, ['/', '/static/app.js', '/static/app.css', '/tiles/1.png', '/data/read', '/redirect']
    .map(path => base + path));
  assert.deepEqual(blocked, ['/unsolicited', '/data/write', '/data/late'].map(path => base + path));
  assert.equal((await nav.audit()).writesReleased, 0);
});

test('Earth renderer handoff is limited to the same-origin versioned launcher resource', async () => {
  const open = 'https://earth.google.com/web/search/Atlanta';
  const renderer = 'https://earth.google.com/static/multi-threaded/versions/20261112_1200_RC02/index.html';
  assert.equal(isEarthRenderer(open, renderer + '?'), true);
  assert.equal(isEarthRenderer(open, renderer + '?destination=other'), false);
  assert.equal(isEarthRenderer(renderer, renderer), false);
  assert.equal(isEarthRenderer(open, renderer.replace('earth.google.com', 'example.com')), false);
  assert.equal(isEarthRenderer(open, renderer.replace('index.html', 'another.html')), false);
  const admit = robotsAdmission({ read: async () => new Response('User-agent: *\nDisallow: /static') });
  await assert.doesNotReject(admit(open));
  await assert.rejects(admit(renderer), /robots.txt disallows/);
});

test('native GUI model points convert into screenshot pixels and reject invalid output', () => {
  const screen = { width: 1200, height: 780 };
  const show = 'showui-2b-q4_k_m';
  const tars = 'ui-tars-1.5-7b-q3_k_m';
  assert.equal(parseGrounding(show, '[0.5, 0.25]', screen).x, 600);
  assert.equal(parseGrounding(tars, "Action: click(start_box='(500,250)')", screen).y, 195);
  assert.equal(parseGrounding(show, '[-1, -1]', screen).x, -1);
  assert.throws(() => parseGrounding(show, '[1, 0]', screen), /outside the image/);
  assert.throws(() => parseGrounding(tars, "Action: type(content='hello')", screen), /invalid point/);
});

test('public click verification falls back when the local point changes no pixels', async () => {
  const { visionBrowser } = await import('../src/vision-browser.mjs');
  const { visionSession } = await import('../src/vision.mjs');
  const url = 'https://canvas.invalid/';
  const html = '<canvas width="500" height="350"></canvas><p id="proof"></p><script>' +
    'document.querySelector("canvas").onclick = e => { if (e.offsetX > 150) proof.textContent = "Opened"; };</script>';
  const browser = await visionBrowser({ offline: new Map([[url, html]]), viewport: { width: 550, height: 460 } });
  try {
    const tab = await browser.tab();
    const calls = [];
    const session = visionSession({ ...tab, publicRead: true }, {
      settleMs: 0,
      ocr: null,
      model: async () => { calls.push('local'); return { x: 50, y: 100, reason: 'First guess' }; },
      fallback: async () => { calls.push('cloud'); return { x: 200, y: 100, reason: 'Target' }; },
    });
    await session.open(url);
    const outcome = await session.act({ op: 'click', target: 'Canvas target', check: { text: 'Opened' } });
    assert.deepEqual(calls, ['local', 'cloud']);
    assert.equal(outcome.modelCalls, 2);
    assert.equal(outcome.action.provider, 'fallback');
    assert.equal(outcome.check.pass, true);
  } finally {
    await browser.close();
  }
});
