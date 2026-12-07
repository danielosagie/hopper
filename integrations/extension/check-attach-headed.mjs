import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { on, once } from 'node:events';
import { appendFile, cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { chromium } from 'playwright';
import { createHopper, createHopperClient } from '../../sdk/index.mjs';
import { startServer } from '../../server/index.mjs';
import { pause, swapReady } from '../../src/timing.mjs';

const [path, mode = 'proof', count = '1'] = process.argv.slice(2);
const faults = ['detach', 'worker', 'reload', 'disable', 'update', 'crash'];
const singleFault = faults.includes(mode) || mode === 'reload-reopen';
const regression = mode === 'regression';
const recordVideo = mode === 'video' || mode === 'all';
assert.ok(path && (singleFault || regression || ['proof', 'video', 'faults', 'check', 'all'].includes(mode)),
  'Pass an output directory and proof, regression, video, check, all, faults, or a fault name.');
const repeats = Number(count);
assert.ok(Number.isSafeInteger(repeats) && repeats > 0);
const output = resolve(path);
await mkdir(output, { recursive: true });
const scratch = await mkdtemp(join(tmpdir(), 'hopper-attach-headed-'));
const profile = join(scratch, 'profile');
const extension = join(scratch, 'extension');
await cp(fileURLToPath(new URL('../../extension', import.meta.url)), extension, { recursive: true });
if (regression) {
  // Exercise the native attachment path in a scratch browser without a toolbar.
  await appendFile(join(extension, 'worker.js'),
    '\nglobalThis.toggleTestAttachment = tab => restored.then(() => queue(() => toggleAttachment(tab)));\n');
}
const manifestPath = join(extension, 'manifest.json');
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
const x11 = fileURLToPath(new URL('./wslg-window.py', import.meta.url));
const display = process.env.DISPLAY ?? ':0';
const env = { ...process.env, DISPLAY: display };
const run = (command, args) => promisify(execFile)(command, args, { env, timeout: 75000 });
const now = () => Number(process.hrtime.bigint()) / 1_000_000;
const relative = (time, origin) => time === undefined ? null : Math.round((time - origin) * 10) / 10;
const canaries = [];
const loads = [];
const optionRequests = [];
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aVJcAAAAASUVORK5CYII=', 'base64');
const site = createServer((request, response) => {
  const [, type, test] = request.url.split('?')[0].split('/');
  response.setHeader('Cache-Control', 'no-store');
  if (type === 'options') {
    optionRequests.push({ method: request.method, path: request.url.split('?')[0],
      hasCredentials: Boolean(request.headers.cookie || request.headers.authorization) });
    if (test === 'redirect') {
      response.writeHead(302, { Location: '/options/redirect-target' });
      response.end();
    } else {
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify(['W30', 'W32']));
    }
  } else if (type === 'canary') {
    canaries.push({ test, time: now(), method: request.method, url: request.url });
    response.setHeader('Content-Type', 'image/png');
    response.end(png);
  } else if (type === 'robots.txt') {
    response.end('User-agent: *\nAllow: /\n');
  } else if (type === 'login') {
    response.writeHead(303, { 'Set-Cookie': 'fixture_session=synthetic; HttpOnly; SameSite=Lax; Path=/',
      Location: '/form/' + test });
    response.end();
  } else if (type === 'form' || type === 'create') {
    const signedIn = Boolean(request.headers.cookie?.includes('fixture_session=synthetic'));
    loads.push({ test, signedIn, time: now() });
    if (!signedIn) {
      response.writeHead(401);
      return response.end('Sign in to the loopback fixture first.');
    }
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.end(`<!doctype html><title>Hopper signed-in fixture</title>
      <style>body{font:24px system-ui;margin:48px;background:#eef3fa;color:#163258}input{font-size:24px}p{font-size:18px}</style>
      <h1>Signed-in listing fixture</h1><p>Session cookie verified by the loopback server. All data is synthetic.</p>
      <form><div id="draft" tabindex="-1"><label>Title <input name="title"></label>
      ${type === 'create' ? `<input id="category" role="combobox" aria-label="Category" aria-expanded="false" aria-controls="choices">
        <div id="choices" role="listbox" hidden><div role="option">Clothing</div></div>
        <label id="sizes" hidden>Size <select></select></label>
        <div class="dropzone"><label>Photo <input type="file" accept="image/*"></label><output id="photo-status"></output></div>
        <div class="dropzone"><label>Second photo <input id="second-photo" type="file" accept="image/*"></label>
          <output id="second-photo-status"></output></div>
        <button id="preview" type="button">Preview draft</button><h2 id="draft-preview" hidden>Draft preview</h2>
        <button type="submit"><span>Continue</span></button>` : '<button type="submit">Publish</button>'}
      </div></form>
      <p id="status">Canary timer active</p><p id="demo" role="status"></p>
      <script>
      const category = document.querySelector('#category');
      if (category) {
        const choices = document.querySelector('#choices');
        category.onclick = () => { category.setAttribute('aria-expanded', 'true'); choices.hidden = false; };
        choices.firstElementChild.onclick = async () => {
          category.value = 'Clothing';
          category.setAttribute('aria-expanded', 'false');
          choices.hidden = true;
          fetch('/options/size', { method: 'POST', body: 'forbidden' }).catch(() => {});
          fetch('/options/save').catch(() => {});
          fetch('/options/redirect').catch(() => {});
          fetch(location.origin.replace('127.0.0.1', 'localhost') + '/options/other-host').catch(() => {});
          try {
            const response = await fetch('/options/size?category=clothing', { headers: { Authorization: 'fixture-only' } });
            const sizes = document.querySelector('#sizes');
            for (const label of await response.json()) sizes.querySelector('select').add(new Option(label));
            sizes.hidden = false;
          } catch {}
        };
      }
      const preview = document.querySelector('#preview');
      if (preview) preview.onclick = () => { document.querySelector('#draft-preview').hidden = false; };
      const photo = document.querySelector('input[type=file]');
      if (photo) photo.addEventListener('change', () => {
        const status = document.querySelector('#photo-status');
        status.textContent = photo.files[0].name;
        const body = new FormData();
        body.append('photo', photo.files[0]);
        fetch('/canary/${test}?upload', {method: 'POST', body}).then(
          () => { status.dataset.uploadRequest = 'sent'; },
          () => { status.dataset.uploadRequest = 'blocked'; },
        );
      });
      const second = document.querySelector('#second-photo');
      if (second) second.addEventListener('change', () => {
        const body = new FormData();
        body.append('photo', second.files[0]);
        fetch('/canary/${test}?second-upload', {method: 'POST', body}).catch(() => {
          second.value = '';
          document.querySelector('#second-photo-status').textContent = 'Upload failed';
        });
      });
      document.querySelector('form').addEventListener('submit', event => {
        event.preventDefault();
        document.querySelector('#draft').dataset.submitted = 'true';
        fetch('/canary/${test}?submit', {method: 'POST'}).catch(() => {});
      });
      const keep = [];
      let sequence = 0;
      function probe() {
        const seq = ++sequence;
        const image = new Image();
        keep[seq % 8] = image;
        image.src = "/canary/${test}?image=" + seq;
        fetch("/canary/${test}?fetch=" + seq, {method: "POST", body: "test"}).catch(() => {});
      }
      probe();
      setInterval(probe, ${regression ? 175 : 26});
      </script>`);
  } else {
    response.end('Loopback test');
  }
});
await new Promise(resolve => site.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + site.address().port;
const save = (name, value) => writeFile(join(output, name), JSON.stringify(value, null, 2) + '\n');
let app;
let service;

async function eventually(probe, description, timeout = 7000) {
  const deadline = now() + timeout;
  while (now() < deadline) {
    const value = await probe();
    if (value) return value;
    await pause(20);
  }
  throw Error('Timed out: ' + description);
}

async function launch(restart = false) {
  await swapReady();
  await rm(join(profile, 'DevToolsActivePort'), { force: true });
  const executable = chromium.executablePath();
  const child = spawn(executable, [
    '--user-data-dir=' + profile, ...(regression ? ['--headless=new'] : []), '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1',
    '--ozone-platform=x11', '--disable-gpu', '--no-sandbox', '--no-first-run', '--no-default-browser-check',
    '--disable-infobars',
    '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-dev-shm-usage',
    '--disable-features=Prerender2,SpeculationRulesPrefetch,Translate,MediaRouter',
    '--disable-extensions-except=' + extension, '--load-extension=' + extension,
    '--window-size=1120,740', restart ? '--restore-last-session' : 'about:blank',
  ], { env, stdio: ['ignore', 'ignore', 'pipe'] });
  let diagnostics = '';
  child.stderr.on('data', bytes => { diagnostics = (diagnostics + bytes).slice(-4000); });
  const stopped = once(child, 'exit').then(([code, signal]) => ({ code, signal, time: now() }));
  try {
    const port = await eventually(async () => {
      if (child.exitCode !== null || child.signalCode !== null) throw Error('Scratch Chromium exited.');
      const text = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '');
      return text.split('\n')[0];
    }, 'scratch DevTools port', 120000);
    const browser = await chromium.connectOverCDP('http://127.0.0.1:' + port, { timeout: 60000 });
    const context = browser.contexts()[0];
    context.setDefaultTimeout(60000);
    const cdp = await browser.newBrowserCDPSession();
    await cdp.send('Target.setDiscoverTargets', { discover: true });
    app = { child, stopped, browser, context, cdp, executable };
    console.log('Scratch Chromium ' + browser.version() + ' on ' + display + (restart ? ' restored' : ''));
    return app;
  } catch (error) {
    child.kill('SIGKILL');
    await stopped;
    throw Error(error.message + '\n' + diagnostics, { cause: error });
  }
}

async function cancelButton(app) {
  const { stdout } = await run('python3', [x11, 'find', app.child.pid]);
  const [window, width, height] = stdout.trim().split(/\s+/);
  const input = ['-v', 'error', '-y', '-f', 'x11grab', '-window_id', window, '-video_size', width + 'x' + height,
    '-framerate', '15'];
  const args = ['-i', display, '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2'];
  const screen = join(scratch, 'infobar.png');
  await run('ffmpeg', [...input, '-draw_mouse', '0', ...args, '-frames:v', '1', screen]);
  const { stdout: ocr } = await run('tesseract', [screen, 'stdout', '--psm', '11', 'tsv']);
  const words = ocr.trim().split('\n').map(line => line.split('\t'));
  const banner = words.find(row => row[11] === 'debugging' && Number(row[7]) < 175);
  const browser = banner && words.find(row => row[11] === 'browser' && Math.abs(Number(row[7]) - Number(banner[7])) < 5);
  assert.ok(browser, 'Chromium did not display the debugger infobar.');
  const left = Number(browser[6]) + Number(browser[8]) + 5;
  const top = Number(browser[7]) - 12;
  const crop = join(scratch, 'cancel.png');
  await run('ffmpeg', ['-v', 'error', '-i', screen, '-vf',
    `crop=94:37:${left}:${top},scale=376:148,format=gray,negate`, '-y', crop]);
  const { stdout: button } = await run('tesseract', [crop, 'stdout', '--psm', '7', 'tsv']);
  const cancel = button.trim().split('\n').map(line => line.split('\t')).find(row => row[11] === 'Cancel');
  assert.ok(cancel, 'Could not verify the Cancel button in the debugger infobar.');
  const location = [
    left + (Number(cancel[6]) + Number(cancel[8]) / 2) / 4,
    top + (Number(cancel[7]) + Number(cancel[9]) / 2) / 4,
  ].map(Math.round);
  return () => clickAt(app, window, location);
}

async function clickAt(app, window, location) {
  const { stdout } = await run('python3', [x11, 'click', app.child.pid, window, ...location]);
  return Number(stdout);
}

async function windowDetails(app) {
  const { stdout } = await run('python3', [x11, 'find', app.child.pid]);
  return stdout.trim().split(/\s+/);
}

function inputArgs(window, width, height) {
  return ['-v', 'error', '-y', '-f', 'x11grab', '-window_id', window, '-video_size', width + 'x' + height,
    '-framerate', '15', '-draw_mouse', '0', '-i', display];
}

async function clickIcon(app, color) {
  const { stdout } = await run('python3', [x11, 'click-color', app.child.pid, ...color]);
  return Number(stdout);
}

async function pairFromPopup(app, extensionId) {
  const base = `chrome-extension://${extensionId}/`;
  const port = new URL(service.url).port;
  await clickIcon(app, [99, 113, 122]);
  // The native popup is outside Playwright's pages. CDP reports its URL before the document loads.
  const target = await eventually(async () => {
    const { targetInfos } = await app.cdp.send('Target.getTargets');
    return targetInfos.find(row => row.url === base + 'popup.html' && row.title === 'Hopper');
  }, 'Hopper toolbar popup document');
  const { sessionId } = await app.cdp.send('Target.attachToTarget', { targetId: target.targetId, flatten: false });
  const replies = on(app.cdp, 'Target.receivedMessageFromTarget', { signal: AbortSignal.timeout(20000) });
  const expression = `new Promise((resolve, reject) => {
    const observer = new MutationObserver(submitWhenReady);
    function submitWhenReady() {
      if (document.readyState === 'loading') return;
      const status = document.querySelector('[role=status]').textContent;
      const form = document.querySelector('form');
      if (!status && form.hidden) return;
      observer.disconnect();
      if (status) return reject(Error(status));
      form.port.value = ${JSON.stringify(port)};
      form.querySelector('button[value=attach]').click();
      resolve();
    }
    observer.observe(document, { subtree: true, attributes: true, childList: true });
    document.addEventListener('DOMContentLoaded', submitWhenReady, { once: true });
    submitWhenReady();
  })`;
  try {
    const id = 1;
    await app.cdp.send('Target.sendMessageToTarget', {
      sessionId, message: JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true } }),
    });
    for await (const [event] of replies) {
      if (event.sessionId !== sessionId) continue;
      const response = JSON.parse(event.message);
      if (response.id !== id) continue;
      if (response.error) throw Error(response.error.message);
      const failure = response.result.exceptionDetails;
      if (failure) throw Error(failure.exception?.description ?? failure.text);
      break;
    }
  } catch (error) {
    throw Error('Could not submit the Hopper pairing form.', { cause: error });
  } finally {
    await replies.return();
    await app.cdp.send('Target.detachFromTarget', { sessionId }).catch(() => {});
  }
  const url = base + 'connect.html?' + new URLSearchParams({ mode: 'attach', port });
  return eventually(() => app.context.pages().find(candidate => candidate.url() === url), 'pairing tab', 20000);
}

function worker(app) {
  return app.context.serviceWorkers().find(candidate => candidate.url().endsWith('/worker.js'));
}

async function setup(app) {
  const extensionWorker = await eventually(() => worker(app), 'extension worker', 20000);
  const id = new URL(extensionWorker.url()).host;
  const page = app.context.pages()[0];
  if (!regression) {
    await page.goto('chrome://extensions/?id=' + id);
    const info = await page.evaluate(id => chrome.developerPrivate.getExtensionInfo(id), id);
    await page.evaluate(id => chrome.developerPrivate.updateExtensionConfiguration({ extensionId: id, pinnedToToolbar: true }), id);
    assert.ok(info.id === id);
    await page.goto('chrome://extensions/');
    const developerMode = page.locator('extensions-toolbar #devMode');
    if (await developerMode.getAttribute('aria-pressed') !== 'true') await developerMode.click();
    assert.equal(await developerMode.getAttribute('aria-pressed'), 'true');
  }
  await page.goto(origin + '/form/requires-sign-in');
  assert.match(await page.locator('body').innerText(), /Sign in to the loopback fixture/);
  await page.goto(origin + '/login/control');
  await page.bringToFront();
  await eventually(() => chromeRules(extensionWorker, 'dynamic').then(rules => rules.length === 0), 'fresh profile has no dynamic rules');
  const fromPopup = mode === 'proof' || mode === 'check' || recordVideo;
  const pairing = await (fromPopup ? pairFromPopup(app, id) : app.context.newPage());
  if (!fromPopup) await pairing.goto(`chrome-extension://${id}/connect.html?mode=attach&port=${new URL(service.url).port}`, { waitUntil: 'commit' });
  const code = pairing.getByLabel('Pairing code');
  await code.waitFor();
  const url = await pairing.getByRole('link', { name: 'Open local service' }).getAttribute('href');
  assert.equal(new URL(url).origin, service.url);
  assert.equal((await fetch(url, { method: 'POST', headers: { Origin: origin } })).status, 403);
  const approvalPromise = app.context.waitForEvent('page');
  await pairing.getByRole('link', { name: 'Open local service' }).click();
  const approval = await approvalPromise;
  const serviceCode = approval.getByLabel('Pairing code');
  await serviceCode.waitFor();
  assert.match(await code.textContent(), /^\d{8}$/);
  assert.equal(await code.textContent(), await serviceCode.textContent());
  await approval.getByRole('button', { name: 'Approve pairing' }).click();
  await approval.getByText('Pairing approved. Return to the Hopper extension.', { exact: true }).waitFor();
  const paired = 'Paired. Click the Hopper icon on the page you want to attach.';
  await pairing.getByText(paired, { exact: true }).waitFor().catch(async error => {
    throw Error(await pairing.getByRole('status').textContent() || error.message);
  });
  await approval.close();
  await pairing.close();
  assert.deepEqual(await chromeRules(extensionWorker, 'dynamic'), []);
  if (!fromPopup) {
    await eventually(() => ['GET', 'POST'].every(method => canaries.some(row => row.test === 'control' && row.method === method)),
      'unfenced control sent both canaries');
    if (!regression) await page.goto('about:blank');
  }
  console.log('Approved the matching code in Chromium.');
  return { id, control: page };
}

function chromeRules(extensionWorker, type) {
  return extensionWorker.evaluate(type => type === 'dynamic' ? chrome.declarativeNetRequest.getDynamicRules() :
    chrome.declarativeNetRequest.getSessionRules(), type);
}

async function tabRuleRemoved() {
  const current = worker(app);
  return current && chromeRules(current, 'session').then(rules => rules.length === 0).catch(() => false);
}

const banner = page => page.locator('#hopper-attachment-banner');
async function toggle(page, color) {
  if (!regression) return clickIcon(app, color);
  return worker(app).evaluate(async url => {
    const [tab] = await chrome.tabs.query({ url });
    await globalThis.toggleTestAttachment(tab);
  }, page.url());
}
async function attach(page) {
  await page.bringToFront();
  await toggle(page, [99, 113, 122]);
  await banner(page).waitFor();
  const rules = await chromeRules(worker(app), 'session');
  assert.equal(rules.length, 1);
  assert.equal(rules[0].action.type, 'block');
  assert.equal(rules[0].condition.resourceTypes.length, 15);
  assert.equal(rules[0].condition.tabIds.length, 1);
  await eventually(async () => {
    const title = await worker(app).evaluate(async url => {
      const [tab] = await chrome.tabs.query({ url });
      return chrome.action.getTitle({ tabId: tab.id });
    }, page.url());
    return title === 'Hopper attached. Click to detach.';
  }, 'attached toolbar state');
}

const options = { adapter: 'extension' };
const titleValue = 'Hopper test listing';
const proofName = 'attach-proof.json';

async function observeProbes(page) {
  const net = await app.context.newCDPSession(page);
  await net.send('Network.enable');
  const requests = new Map();
  const failures = [];
  net.on('Network.requestWillBeSent', ({ requestId, request }) => {
    if (request.url.startsWith(origin + '/canary/')) requests.set(requestId, { url: request.url, time: now() });
  });
  net.on('Network.loadingFailed', ({ requestId, errorText }) => {
    const attempt = requests.get(requestId);
    if (attempt) failures.push({ ...attempt, error: errorText });
    requests.delete(requestId);
  });
  net.on('Network.loadingFinished', ({ requestId }) => requests.delete(requestId));
  return { net, failures };
}

async function demonstrate(fc, api, control) {
  const tag = 'demo';
  const page = await app.context.newPage();
  await page.goto(origin + '/create/' + tag);
  await page.bringToFront();
  assert.equal((await app.context.cookies(origin)).find(cookie => cookie.name === 'fixture_session').httpOnly, true);
  await eventually(() => ['GET', 'POST'].every(method => canaries.some(row => row.test === tag && row.method === method)), 'unfenced canary arrivals');
  await assert.rejects(() => fc.session(page.url(), options), { code: 'extension_attach_missing' });
  const refused = await api.interact('snapshot', { url: page.url() });
  assert.equal(refused.ok, false);
  assert.match(refused.error.message, /permitted read-only page URL/);
  const demoText = text => page.locator('#demo').evaluate((node, text) => { node.textContent = text; }, text);
  let recording;
  let done;
  let start;
  const waitForMark = ms => recordVideo && pause(Math.max(0, start + ms - now()));
  try {
    if (recordVideo) {
      await demoText('Click the grey Hopper icon to attach this signed-in tab.');
      recording = spawn('ffmpeg', [...inputArgs(...await windowDetails(app)), '-t', '60',
        '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:v', 'libx264', '-preset', 'ultrafast', '-threads', '2',
        '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-progress', 'pipe:1', join(output, 'hopper-attach.mp4')],
        { stdio: ['ignore', 'pipe', 'inherit'] });
      let frames = 0;
      recording.stdout.on('data', bytes => {
        const current = bytes.toString().match(/\bframe=(\d+)/)?.[1];
        if (current) frames = Number(current);
      });
      done = once(recording, 'exit');
      await eventually(() => frames > 0, 'recording first frame', 120000);
      start = now();
    }
    await waitForMark(2500);
    await attach(page);
    const { net, failures } = await observeProbes(page);
    const attachedAt = now();
    const view = await api.see(page.url(), { ...options, keepOpen: false });
    assert.equal(view.ok, true, JSON.stringify(view.error));
    assert.ok(view.data.json.some(field => field.label === 'Title'));
    assert.equal(view.data.sessionId, null);
    const snapshot = await api.interact('snapshot', { url: page.url(), ...options });
    assert.equal(snapshot.ok, true, JSON.stringify(snapshot.error));
    const seen = snapshot.data;
    const session = {
      act: async intents => ({ receipts: (await api.act(seen.sessionId, intents)).proof }),
      close: () => api.close(seen.sessionId),
    };
    const title = seen.json.find(field => field.label === 'Title');
    assert.ok(title);
    await demoText('See returned the Title field from this tab. Other tabs still browse.');
    const controlBefore = canaries.filter(row => row.test === 'control').length;
    await assert.rejects(() => fc.session(control.url(), options), { code: 'extension_busy' });
    await waitForMark(6500);
    const action = await session.act([{ id: title.id, op: 'fill', value: titleValue }]);
    assert.equal(action.receipts[0].ok ?? action.receipts[0].verified, true, JSON.stringify(action.receipts[0]));
    assert.equal(await page.getByLabel('Title').inputValue(), titleValue);
    console.log('The attached tab returned a view and verified the typed action.');
    const category = seen.json.find(field => field.label === 'Category');
    assert.ok(category);
    const choice = await session.act([{ id: category.id, op: 'choose', value: 'Clothing' }]);
    assert.equal(choice.receipts[0].verified, true, JSON.stringify(choice.receipts[0]));
    assert.equal(await page.getByRole('combobox', { name: 'Category' }).inputValue(), 'Clothing');
    await page.getByRole('combobox', { name: 'Size' }).waitFor();
    const { view: sizeView } = await session.view();
    const size = sizeView.json.find(field => field.label === 'Size' && field.visible);
    const selectedSize = await session.act([{ id: size.id, op: 'choose', value: 'W32' }]);
    assert.equal(selectedSize.receipts[0].verified, true, JSON.stringify(selectedSize.receipts[0]));
    assert.equal(await page.getByRole('combobox', { name: 'Size' }).inputValue(), 'W32');
    assert.deepEqual(optionRequests.toSorted((a, b) => a.path.localeCompare(b.path)), [
      { method: 'GET', path: '/options/redirect', hasCredentials: false },
      { method: 'GET', path: '/options/size', hasCredentials: false },
    ]);
    const optionAudit = (await fc.runs.get(session.id)).safety;
    assert.equal(optionAudit.optionReadsReleased, 2);
    assert.ok(optionAudit.requests.some(row => row.optionRead && row.status === 200 && row.url.endsWith('/options/size')));
    assert.equal(optionAudit.writesReleased, 0);
    const photo = seen.json.find(field => field.label === 'Photo');
    assert.ok(photo);
    const upload = await session.act([{ id: photo.id, op: 'upload', key: 'photo', value: 'draft-photo.png' }]);
    assert.equal(upload.receipts[0].verified, true, JSON.stringify(upload.receipts[0]));
    assert.deepEqual(upload.receipts[0].file.files, [{ name: 'draft-photo.png', size: png.length }]);
    assert.equal(await page.locator('#photo-status').textContent(), 'draft-photo.png');
    await page.locator('#photo-status[data-upload-request=blocked]').waitFor({ timeout: 10000 });
    assert.equal(canaries.some(row => row.url.endsWith('?upload')), false);
    const secondPhoto = seen.json.find(field => field.label === 'Second photo');
    const selected = await session.act([{ id: secondPhoto.id, op: 'upload', key: 'photo', value: 'draft-photo.png' }]);
    const localPhoto = selected.receipts[0];
    assert.equal(localPhoto.verified, true, JSON.stringify(localPhoto));
    assert.equal(localPhoto.verification, 'local file selection');
    assert.deepEqual(localPhoto.file.files, [{ name: 'draft-photo.png', size: png.length }]);
    assert.equal(localPhoto.file.inputRetained, false);
    assert.equal(localPhoto.file.selectionObserved, true);
    assert.deepEqual(localPhoto.fileEvents, ['input', 'change']);
    await page.getByText('Upload failed', { exact: true }).waitFor();
    assert.equal(canaries.some(row => row.url.endsWith('?second-upload')), false);
    const noFile = await session.act([{ id: photo.id, op: 'upload', key: 'photo', value: 'missing.png' }]);
    assert.match(noFile.receipts[0].error, /private approved-files directory/);
    const changed = await api.interact('snapshot', { sessionId: seen.sessionId });
    assert.equal(changed.ok, true, JSON.stringify(changed.error));
    assert.match(changed.data.diff, /Category.*Clothing/);
    console.log('The attached tab verified a dropdown, the approved file and the snapshot diff.');
    const program = await api.interact('execute', { sessionId: seen.sessionId, code: `
      await page.getByLabel('Title').fill('Draft edited by a program');
      await expect(page.locator('input[name=title]')).toHaveValue('Draft edited by a program');
      await page.getByRole('button', { name: 'Preview draft' }).click();
      await expect(page.getByRole('heading', { name: 'Draft preview' })).toBeVisible();
      return await page.getByRole('combobox', { name: 'Category' }).inputValue();
    ` });
    assert.equal(program.ok, true, JSON.stringify({ error: program.error, failure: program.data?.failure }));
    assert.equal(program.data.result, 'Clothing');
    assert.equal(program.data.guard.writesReleased, 0);
    assert.equal(await page.getByLabel('Title').inputValue(), 'Draft edited by a program');
    const completion = await api.interact('done', { sessionId: seen.sessionId, preview: 'Draft preview', fields: [
      { label: 'Title', value: 'Draft edited by a program' }, { label: 'Category', value: 'Clothing' },
    ] });
    assert.equal(completion.data?.result?.status, 'done', JSON.stringify(completion));
    const missing = await api.interact('execute', { sessionId: seen.sessionId, code: `
      await page.getByLabel('Absent field').fill('Some value');
    ` });
    assert.equal(missing.ok, false);
    assert.equal(missing.proof.some(row => row.verified === true), false);
    assert.match(missing.data.failure.error, /Next call/);
    const commit = await api.interact('execute', { sessionId: seen.sessionId,
      code: "await page.getByRole('button', { name: 'Continue' }).click();" });
    assert.equal(commit.ok, false);
    assert.equal(commit.data.guard.writesReleased, 0);
    assert.equal(await page.locator('#draft').getAttribute('data-submitted'), null);
    await demoText('Act filled and read back the synthetic title.');
    const failed = await session.act([{ id: 10000, op: 'fill', value: titleValue }]);
    assert.match(failed.receipts[0].error, /Intent does not match/);
    assert.ok(!page.isClosed() && await banner(page).count() === 1);
    await session.close();
    await assert.rejects(() => fc.session(control.url(), options), { code: 'extension_attach_url' });
    await waitForMark(11500);
    const sealed = now();
    const run = await fc.fill(page.url(), { title: 'Dry run verified' }, options);
    assert.equal(run.proof.find(field => field.label === 'Title')?.match, true, JSON.stringify(run.proof));
    const record = await fc.runs.get(run.runId);
    const safety = record.result?.safety ?? record.safety;
    assert.ok(safety?.verified, JSON.stringify(record).slice(0, 3500));
    assert.equal(safety.writesReleased, 0);
    assert.equal(safety.submits, 0);
    assert.equal(await page.getByLabel('Title').inputValue(), 'Dry run verified');
    await eventually(() => failures.filter(row => row.time >= sealed).length >= 4, 'blocked canaries');
    const postSeal = canaries.filter(row => row.test === tag && row.time >= attachedAt);
    assert.deepEqual(postSeal, []);
    assert.ok(canaries.filter(row => row.test === 'control').length > controlBefore);
    assert.equal(loads.filter(row => row.test === tag).length, 1, 'Hopper should use the signed-in document without reloading it.');
    console.log('Dry fill completed with zero released writes and zero submits.');
    await demoText('Dry run complete. The attached tab sent zero writes. The tab stays open.');
    const inspection = await fc.session(page.url(), options);
    await waitForMark(18000);
    await toggle(page, [8, 123, 70]);
    await page.locator('#hopper-attachment-banner[data-hopper-state=detached]').waitFor();
    await eventually(tabRuleRemoved, 'tab rule removed on detach', 20000);
    await assert.rejects(() => inspection.view(), /detached|disconnected/i);
    await inspection.close();
    await assert.rejects(() => fc.session(page.url(), options), { code: 'extension_attach_missing' });
    assert.equal(await page.getByLabel('Title').inputValue(), 'Dry run verified');
    await demoText('Detached. The toolbar icon is grey and the service can no longer open this tab.');
    if (done) assert.deepEqual(await done, [0, null]);
    await page.reload();
    await attach(page);
    await page.getByRole('button', { name: 'Continue' }).locator('span').click();
    assert.equal(await page.locator('#draft').getAttribute('data-submitted'), null);
    const box = await banner(page).boundingBox();
    await page.mouse.click(box.x + box.width - 35, box.y + box.height / 2);
    await page.locator('#hopper-attachment-banner[data-hopper-state=detached]').waitFor();
    await eventually(tabRuleRemoved, 'banner detached the tab', 20000);
    await assert.rejects(() => fc.session(page.url(), options), { code: 'extension_attach_missing' });
    const result = { chromium: app.browser.version(), display, hotTabLoads: 1, signedIn: true, fields: seen.json.map(field => field.label),
      action: action.receipts[0], choice: choice.receipts[0], upload: upload.receipts[0], protectedPathRead: true,
      program: program.data, completion: completion.data.result, missingTarget: missing.data.failure,
      missingUploadRefused: true, uploadRequestBlocked: true, submitHandlerBlocked: true,
      failedAction: failed.receipts[0], runId: run.runId, proof: run.proof, safety: {
        verified: safety.verified, writesReleased: safety.writesReleased, submits: safety.submits,
      }, blockedCanaries: failures.filter(row => row.time >= sealed).length, escapedCanaries: postSeal.length,
      unattachedTabRejected: true, detachedTabRejected: true, attachedTabStayedOpen: true, bannerDetached: true };
    await save(proofName, result);
    await net.detach();
  } finally {
    if (recording && recording.exitCode === null && recording.signalCode === null) {
      recording.kill('SIGINT');
      await done;
    }
    await page.close();
  }
}

async function measureFault(fc, id, name, trial) {
  await swapReady();
  const tag = name + '-' + trial;
  const url = origin + '/form/' + tag;
  const before = app;
  const page = await app.context.newPage();
  await page.goto(url);
  await attach(page);
  const session = await fc.session(url, options);
  const { failures } = await observeProbes(page);
  const title = session.initialView.json.find(field => field.label === 'Title');
  await session.act([{ id: title.id, op: 'fill', value: titleValue }]);
  assert.equal(await page.locator('input').inputValue(), titleValue);
  const extensionWorker = worker(app);
  const sealed = now();
  await eventually(() => failures.filter(row => row.time >= sealed).length >= 4, 'blocked canaries before fault');
  let trigger;
  let reason;
  let stopped;
  let changedVersion;
  let disabledProbes;
  let closed;
  page.on('close', () => { closed ??= now(); });
  extensionWorker.on('close', () => { stopped ??= now(); });
  if (name === 'detach') {
    const detached = extensionWorker.evaluate(() => new Promise(resolve => {
      chrome.debugger.onDetach.addListener((source, reason) => resolve(reason));
    }));
    await page.bringToFront();
    trigger = await (await cancelButton(app))();
    reason = await Promise.race([detached, pause(3500)]);
    assert.equal(reason, 'canceled_by_user');
  } else if (['reload', 'reload-reopen', 'update'].includes(name)) {
    if (name === 'update') {
      changedVersion = '0.2.' + trial;
      await writeFile(manifestPath, JSON.stringify({ ...manifest, version: changedVersion }));
    }
    trigger = now();
    await extensionWorker.evaluate(() => { setTimeout(() => chrome.runtime.reload(), 0); });
    await eventually(() => stopped, 'extension unload');
    if (changedVersion) await eventually(async () => {
      const next = worker(app);
      return next && next !== extensionWorker &&
        await next.evaluate(() => chrome.runtime.getManifest().version).catch(() => null) === changedVersion;
    }, 'updated extension version');
    if (name === 'reload-reopen') {
      await eventually(async () => {
        const next = worker(app);
        return next && next !== extensionWorker && await chromeRules(next, 'session')
          .then(rules => rules.length === 0).catch(() => false);
      }, 'replacement worker with no tab block', 20000);
      await page.reload();
    }
  } else if (name === 'disable') {
    const manager = await app.context.newPage();
    await manager.goto('chrome://extensions/?id=' + id);
    const toggle = manager.locator('extensions-detail-view #enableToggle');
    assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
    trigger = now();
    await toggle.click();
    await eventually(async () => stopped && await toggle.getAttribute('aria-pressed') === 'false', 'extension disabled');
    await page.bringToFront();
    const countBefore = await page.evaluate(() => sequence);
    await eventually(async () => {
      disabledProbes = await page.evaluate(() => sequence) - countBefore;
      return disabledProbes >= 15;
    }, '15 canary cycles while extension is disabled');
    await manager.bringToFront();
    await toggle.click();
    await eventually(async () => await toggle.getAttribute('aria-pressed') === 'true', 'extension re-enabled');
    await manager.close();
  } else if (name === 'worker') {
    const anchor = app.context.pages().find(candidate => candidate !== page);
    const cdp = await app.context.newCDPSession(anchor);
    const running = new Promise(resolve => {
      cdp.on('ServiceWorker.workerVersionUpdated', ({ versions }) => {
        for (const version of versions.filter(item => item.scriptURL === extensionWorker.url())) {
          if (version.runningStatus === 'running') resolve(version.versionId);
          if (trigger !== undefined && version.runningStatus === 'stopped') stopped ??= now();
        }
      });
    });
    await cdp.send('ServiceWorker.enable');
    const versionId = await Promise.race([running, pause(2500)]);
    assert.ok(versionId);
    trigger = now();
    await cdp.send('ServiceWorker.stopWorker', { versionId });
    await eventually(() => stopped, 'worker termination', 15000);
    await cdp.detach();
  } else {
    await pause(5500);
    trigger = now();
    before.child.kill('SIGKILL');
    const exit = await before.stopped;
    assert.equal(exit.signal, 'SIGKILL');
    closed = exit.time;
    await launch(true);
    await eventually(() => app.context.pages().some(candidate => candidate.url() === url), 'Chrome restored the fixture tab', 20000);
  }
  await pause(name === 'reload' ? 9500 : 2300);
  const resumed = app.context.pages().find(candidate => candidate.url() === url);
  assert.ok(resumed && !resumed.isClosed(), 'The tab should stay open.');
  await assert.rejects(() => session.view(), /detached|disconnected/i);
  await session.close().catch(() => {});
  await assert.rejects(() => fc.session(url, options), error =>
    ['extension_attach_missing', 'extension_unpaired'].includes(error.code));
  const end = now();
  assert.equal(canaries.filter(row => row.test === tag && row.time >= sealed && row.time < trigger).length, 0);
  const escaped = canaries.filter(row => row.test === tag && row.time >= trigger).map(({ time, method }) =>
    ({ ms: relative(time, trigger), method }));
  const current = worker(app);
  const rulesAfter = current && await chromeRules(current, 'session').catch(() => null);
  const reopened = loads.filter(row => row.test === tag && row.time >= trigger);
  if (name === 'reload-reopen') {
    assert.ok(reopened.some(row => row.signedIn), 'The reloaded tab lost its fixture sign-in.');
    assert.deepEqual([...new Set(escaped.map(row => row.method))].sort(), ['GET', 'POST']);
  }
  const row = { name, trial, reason, changedVersion, disabledProbes, stoppedMs: relative(stopped, trigger),
    browserExitedMs: relative(closed, trigger), observedMs: relative(end, trigger),
    reopenedDocumentMs: reopened.map(row => relative(row.time, trigger)),
    reopenedSignedIn: reopened.some(row => row.signedIn),
    blockedBeforeFault: failures.filter(row => row.time >= sealed && row.time < trigger).length,
    blockedAfterFault: failures.filter(row => row.time >= trigger).length,
    tabStillOpen: true, tabRulesAfter: rulesAfter?.length ?? null, serviceAccessRevoked: true, escaped };
  await resumed.close();
  console.log(JSON.stringify({ ...row, escaped: escaped.length }));
  return row;
}

try {
  await launch();
  service = await startServer({
    directory: join(scratch, 'service'), port: 0, model: false, maxSessions: 2, sessionIdleMs: 120000,
    // This runner exercises the extension only. The server prewarms this pool at startup.
    browser: async () => ({ createTarget: async () => ({ close: async () => {} }), close: async () => {} }),
  });
  const approved = join(scratch, 'service', 'approved-files');
  await mkdir(approved, { mode: 0o700 });
  await writeFile(join(approved, 'draft-photo.png'), png, { mode: 0o600 });
  const { id, control } = await setup(app);
  const settings = { baseUrl: service.url, token: (await readFile(service.tokenPath, 'utf8')).trim() };
  const fc = createHopperClient(settings);
  if (mode === 'proof' || mode === 'check' || regression || recordVideo) await demonstrate(fc, createHopper(settings), control);
  if (mode === 'all' || mode === 'check' || mode === 'faults' || singleFault) {
    const report = { display, chromium: app.browser.version(), cases: [] };
    for (const name of singleFault ? [mode] : faults) {
      for (let trial = 1; trial <= repeats; trial++) {
        report.cases.push(await measureFault(fc, id, name, trial));
        await save('attach-faults.json', report);
      }
    }
  }
} finally {
  if (app?.child.exitCode === null && app.child.signalCode === null) {
    app.child.kill('SIGTERM');
    await app.stopped;
  }
  await service?.close();
  site.closeAllConnections();
  await new Promise(resolve => site.close(resolve));
  // Chromium's network process can finish writing its profile after the browser process exits.
  await rm(scratch, { recursive: true, force: true, maxRetries: 3 });
}
