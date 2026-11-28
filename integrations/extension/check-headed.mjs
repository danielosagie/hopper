import { hopperEnv } from '../../src/env.mjs';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { chromium } from 'playwright';
import { createHopperClient } from '../../sdk/index.mjs';
import { startServer } from '../../server/index.mjs';
import { pause, swapReady } from '../../src/timing.mjs';

const [path, only, count = '10'] = process.argv.slice(2);
assert.ok(path, 'Pass an output directory.');
const cases = ['detach', 'worker', 'crash', 'reload', 'disable', 'update'];
assert.ok(!only || only.split(',').every(name => cases.includes(name)), 'Pass a known fault name.');
const repeats = Number(count);
assert.ok(Number.isSafeInteger(repeats) && repeats > 0, 'Pass a positive trial count.');
const output = resolve(path);
await mkdir(output, { recursive: true });
const scratch = await mkdtemp(join(tmpdir(), 'fc-headed-chromium-'));
const profile = join(scratch, 'profile');
const extension = join(scratch, 'extension');
await cp(hopperEnv('HOPPER_EXTENSION_SOURCE') ?? fileURLToPath(new URL('../../extension', import.meta.url)), extension, { recursive: true });
const manifestPath = join(extension, 'manifest.json');
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
const fixtureRoot = fileURLToPath(new URL('../../fixtures', import.meta.url));
const x11 = fileURLToPath(new URL('./wslg-window.py', import.meta.url));
const display = process.env.DISPLAY ?? ':0';
const env = { ...process.env, DISPLAY: display };
const run = (command, args) => promisify(execFile)(command, args, { env, timeout: 10000 });
const now = () => Number(process.hrtime.bigint()) / 1_000_000;
const relative = (time, origin) => time === undefined ? null : Math.round((time - origin) * 10) / 10;
const canaries = [];
const loads = [];
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aVJcAAAAASUVORK5CYII=', 'base64');
const site = createServer((request, response) => {
  const [, type, test] = request.url.split('?')[0].split('/');
  response.setHeader('Cache-Control', 'no-store');
  if (type === 'canary') {
    canaries.push({ test, time: now(), method: request.method, url: request.url });
    response.setHeader('Content-Type', 'image/png');
    response.end(png);
  } else if (type === 'form') {
    loads.push({ test, time: now() });
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.end(`<!doctype html><title>Hopper resilience test</title>
      <style>body{font:24px system-ui;margin:48px;background:#eef3fa;color:#163258}input{font-size:24px}p{font-size:18px}</style>
      <h1>Hopper resilience test</h1><p>Loopback-only canary with synthetic form data</p>
      <form><label>Title <input name="title"></label> <button type="submit">Publish</button></form>
      <p id="status">Canary timer active</p>
      <script>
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
      setInterval(probe, 26);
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
    '--user-data-dir=' + profile, '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1',
    '--ozone-platform=x11', '--no-sandbox', '--no-first-run', '--no-default-browser-check',
    '--disable-infobars',
    '--disable-background-networking', '--disable-component-update', '--disable-sync',
    '--disable-features=Prerender2,SpeculationRulesPrefetch,Translate,MediaRouter',
    '--disable-extensions-except=' + extension, '--load-extension=' + extension,
    '--window-size=1120,740', restart ? '--restore-last-session' : 'about:blank',
  ], { env, stdio: ['ignore', 'ignore', 'ignore'] });
  const stopped = once(child, 'exit').then(([code, signal]) => ({ code, signal, time: now() }));
  try {
    const port = await eventually(async () => {
      const text = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '');
      return text.split('\n')[0];
    }, 'scratch DevTools port');
    const browser = await chromium.connectOverCDP('http://127.0.0.1:' + port, { timeout: 8000 });
    const context = browser.contexts()[0];
    const cdp = await browser.newBrowserCDPSession();
    await cdp.send('Target.setDiscoverTargets', { discover: true });
    app = { child, stopped, browser, context, cdp, executable };
    return app;
  } catch (error) {
    child.kill('SIGKILL');
    await stopped;
    throw error;
  }
}

async function recording(app, trial) {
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
  const video = trial === 1 && spawn('ffmpeg', [...input, ...args, '-c:v', 'libx264', '-threads', '2', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
    join(output, 'extension-detach.mp4')], { stdio: ['ignore', 'ignore', 'ignore'] });
  const ended = video && once(video, 'exit');
  return {
    async click() {
      const { stdout: stamp } = await run('python3', [x11, 'click', app.child.pid, window, ...location]);
      return Number(stamp);
    },
    async stop() {
      if (!video) return;
      video.kill('SIGINT');
      const [code] = await ended;
      assert.ok(code === 255 || code === 0, 'Could not record the scratch Chromium window.');
    },
  };
}

async function pair(app, id) {
  if (!id) {
    const worker = await eventually(() => app.context.serviceWorkers().find(worker => worker.url().endsWith('/worker.js')), 'extension worker');
    id = new URL(worker.url()).host;
  }
  const page = await app.context.newPage();
  await page.goto('chrome-extension://' + id + '/pair.html');
  await page.getByLabel('Service port').fill(new URL(service.url).port);
  await page.getByLabel('Pairing token').fill((await readFile(service.pairingTokenPath, 'utf8')).trim());
  await page.getByLabel('Approved hosts').fill('127.0.0.1');
  await page.getByLabel('Synthetic fixture folder').fill(fixtureRoot);
  await page.getByRole('button', { name: 'Pair', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('[role=status]').textContent === 'Paired.');
  await page.close();
  return id;
}

async function popup(app, id) {
  const page = await app.context.newPage();
  await page.goto('chrome-extension://' + id + '/popup.html');
  return page;
}

async function toggleBrowse(page, enable) {
  await page.getByRole('button', { name: enable ? 'Turn on browse mode' : 'Turn off browse mode' }).click();
  await page.getByText(enable ? 'Browse mode is on.' : 'Browse mode is off.', { exact: true }).waitFor();
}

async function enableDeveloperMode(app) {
  const page = await app.context.newPage();
  try {
    await page.goto('chrome://extensions/');
    const toggle = page.locator('extensions-toolbar #devMode');
    if (await toggle.getAttribute('aria-pressed') !== 'true') await toggle.click();
    assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
  } finally {
    await page.close();
  }
}

async function stopBrowser(app) {
  if (!app || app.child.exitCode !== null || app.child.signalCode !== null) return;
  app.child.kill('SIGTERM');
  await app.stopped;
}

const report = { display, chromium: '', version: manifest.version, repeats, cases: [] };
try {
  service = await startServer({ directory: join(scratch, 'service'), port: 0, model: false, sessionIdleMs: 120000 });
  app = await launch();
  if (!hopperEnv('HOPPER_DIAGNOSE_RELOAD')) await enableDeveloperMode(app);
  report.chromium = app.browser.version();
  report.executable = app.executable;
  const id = await pair(app);
  report.pairing = 'Paired.';
  const fc = createHopperClient({ baseUrl: service.url, token: (await readFile(service.tokenPath, 'utf8')).trim() });
  const control = await app.context.newPage();
  if (manifest.action?.default_popup) {
    const worker = app.context.serviceWorkers().find(worker => worker.url().endsWith('/worker.js'));
    const profileRules = await worker.evaluate(() => chrome.declarativeNetRequest.getDynamicRules());
    assert.equal(profileRules.length, 2);
    assert.ok(profileRules.some(rule => rule.action.type === 'block' && rule.condition.resourceTypes.length > 10));
    assert.ok(profileRules.some(rule => rule.action.type === 'allow' && rule.condition.initiatorDomains?.[0] === id &&
      rule.condition.resourceTypes.join() === 'websocket' && rule.condition.regexFilter.endsWith('/v1/extension$')));
    await assert.rejects(() => control.goto(origin + '/form/deny-control'), /ERR_BLOCKED_BY_CLIENT/);
    assert.equal(loads.some(row => row.test === 'deny-control'), false);
    const settings = await popup(app, id);
    await toggleBrowse(settings, true);
    await assert.rejects(() => fc.session(origin + '/form/browse-control', { adapter: 'extension' }), /Turn off browse mode/);
    await control.goto(origin + '/form/control');
    await eventually(() => ['GET', 'POST'].every(method => canaries.some(row => row.test === 'control' && row.method === method)), 'canary positive control');
    await toggleBrowse(settings, false);
    await assert.rejects(() => control.goto(origin + '/form/deny-control'), /ERR_BLOCKED_BY_CLIENT/);
    assert.equal(loads.some(row => row.test === 'deny-control'), false);
    await settings.close();
    report.browseControl = 'Profile deny, explicit browse permission, and refusal to run while browsing';
  } else {
    await control.goto(origin + '/form/control');
    await eventually(() => ['GET', 'POST'].every(method => canaries.some(row => row.test === 'control' && row.method === method)), 'canary positive control');
  }
  report.positiveControl = ['GET', 'POST'];
  await control.close();
  const selected = cases.filter(name => !only || only.split(',').includes(name));
  let patchVersion = Number(manifest.version.split('.').at(-1));
  const trials = selected.flatMap(name => Array.from({ length: repeats }, (_, index) => ({ name, trial: index + 1 })));
  for (const { name, trial } of trials) {
    await swapReady();
    const tag = name + '-' + trial;
    const url = origin + '/form/' + tag;
    const session = await eventually(() => fc.session(url, { adapter: 'extension' }).catch(error => {
      if (error.code !== 'extension_unpaired') throw error;
    }), 'extension pairing after startup');
    let video;
    let closed;
    let event;
    let targetId;
    let page;
    let restored;
    let stoppedWorkerAt;
    let replacementStarted;
    let absentAfterRestart;
    let extensionPage;
    const failures = [];
    const originalApp = app;
    const row = { name, trial };
    try {
      const title = session.initialView.json.find(field => field.label === 'Title');
      assert.ok(title, 'Could not find the synthetic title field.');
      page = await eventually(() => app.context.pages().find(page => page.url() === url), 'working tab');
      if (manifest.action?.default_popup && !report.browseRefusedDuringRun) {
        const settings = await popup(app, id);
        await settings.getByRole('button', { name: 'Turn on browse mode' }).click();
        await settings.getByText('Close the working tab before turning on browse mode.', { exact: true }).waitFor();
        await settings.close();
        report.browseRefusedDuringRun = true;
      }
      if (name === 'disable') {
        extensionPage = await app.context.newPage();
        await extensionPage.goto('chrome://extensions/?id=' + id);
        await extensionPage.locator('extensions-detail-view #enableToggle').waitFor();
      }
      await page.bringToFront();
      const { targetInfos } = await app.cdp.send('Target.getTargets');
      targetId = targetInfos.find(target => target.type === 'page' && target.url === url)?.targetId;
      assert.ok(targetId);
      const targetDestroyed = event => {
        if (event.targetId === targetId) closed ??= now();
      };
      app.cdp.on('Target.targetDestroyed', targetDestroyed);
      page.once('close', () => originalApp.cdp.off('Target.targetDestroyed', targetDestroyed));
      page.once('close', () => { if (name !== 'crash') closed ??= now(); });
      const net = await app.context.newCDPSession(page);
      await net.send('Network.enable');
      const requests = new Map();
      net.on('Network.requestWillBeSent', ({ requestId, request }) => {
        if (request.url.startsWith(origin + '/canary/')) requests.set(requestId, { url: request.url, time: now() });
      });
      net.on('Network.loadingFailed', ({ requestId, errorText }) => {
        const attempt = requests.get(requestId);
        if (attempt) failures.push({ ...attempt, error: errorText });
      });
      const result = await session.act([{ id: title.id, op: 'fill', value: 'Hopper test' }]);
      assert.equal(await page.locator('input').inputValue(), 'Hopper test');
      row.fill = result.actions?.[0]?.proof ?? 'Synthetic value read back from the working tab';
      const worker = await eventually(() => app.context.serviceWorkers().find(worker => worker.url() === 'chrome-extension://' + id + '/worker.js'), 'paired worker');
      const onWorker = candidate => {
        if (candidate !== worker && candidate.url() === worker.url()) replacementStarted ??= now();
      };
      app.context.on('serviceworker', onWorker);
      page.once('close', () => originalApp.context.off('serviceworker', onWorker));
      const sealed = now();
      row.blockRules = await worker.evaluate(async () => (await chrome.declarativeNetRequest.getSessionRules())
        .filter(rule => rule.action.type === 'block').map(rule => ({ types: rule.condition.resourceTypes.length, tabs: rule.condition.tabIds.length })));
      assert.ok(row.blockRules.some(rule => rule.types > 10 && rule.tabs === 1), 'No all-resource tab rule after filling.');
      await eventually(() => failures.filter(row => row.time >= sealed).length >= 4, 'canary attempts under the active network fence');
      if (name === 'detach') {
        const detach = worker.evaluate(() => new Promise(resolve => {
          chrome.debugger.onDetach.addListener((source, reason) => resolve(reason));
        }));
        detach.catch(() => {});
        video = await recording(app, trial);
        await pause(1000);
        event = await video.click();
        row.trigger = 'Chromium infobar Cancel';
        row.reason = await Promise.race([detach, pause(3500)]);
        assert.equal(row.reason, 'canceled_by_user');
      } else if (name === 'reload' || name === 'update') {
        row.trigger = 'chrome.runtime.reload';
        if (name === 'update') {
          const version = [...manifest.version.split('.').slice(0, -1), ++patchVersion].join('.');
          await writeFile(manifestPath, JSON.stringify({ ...manifest, version }));
          row.updateVersion = version;
        }
        worker.once('close', () => { stoppedWorkerAt = now(); });
        event = now();
        await worker.evaluate(() => { setTimeout(() => chrome.runtime.reload(), 0); });
        if (row.updateVersion) await eventually(async () => {
          const next = app.context.serviceWorkers().find(candidate => candidate !== worker && candidate.url() === worker.url());
          return next && await next.evaluate(() => chrome.runtime.getManifest().version).catch(() => null) === row.updateVersion;
        }, 'updated extension version');
      } else if (name === 'disable') {
        row.trigger = 'Chrome extension manager disable and re-enable';
        await extensionPage.bringToFront();
        const toggle = extensionPage.locator('extensions-detail-view #enableToggle');
        assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
        worker.once('close', () => { stoppedWorkerAt = now(); });
        event = now();
        await toggle.click();
        await eventually(async () => await toggle.getAttribute('aria-pressed') === 'false' && stoppedWorkerAt, 'extension disabled');
        await page.bringToFront();
        const before = await page.evaluate(() => sequence);
        // Keep the extension disabled while the still-open page tries both probes.
        await eventually(async () => await page.evaluate(() => sequence) >= before + 15, 'canaries while the extension is disabled');
        row.disabledProbes = await page.evaluate(() => sequence) - before;
        await extensionPage.bringToFront();
        row.reenableMs = relative(now(), event);
        await toggle.click();
        await eventually(async () => await toggle.getAttribute('aria-pressed') === 'true', 'extension re-enabled');
        await extensionPage.close();
      } else if (name === 'worker') {
        row.trigger = 'Chromium ServiceWorker.stopWorker';
        const anchor = app.context.pages().find(candidate => candidate !== page);
        const controlSession = await app.context.newCDPSession(anchor);
        const versionId = new Promise(resolve => {
          controlSession.on('ServiceWorker.workerVersionUpdated', ({ versions }) => {
            for (const version of versions.filter(version => version.scriptURL === worker.url())) {
              if (version.runningStatus === 'running') resolve(version.versionId);
              if (event !== undefined && version.runningStatus === 'stopped') stoppedWorkerAt ??= now();
            }
          });
        });
        await controlSession.send('ServiceWorker.enable');
        const version = await Promise.race([versionId, pause(2500)]);
        assert.ok(version, 'Could not identify the running extension service worker.');
        event = now();
        await controlSession.send('ServiceWorker.stopWorker', { versionId: version });
        await eventually(() => stoppedWorkerAt, 'service worker stop', 2000).catch(() => {});
      } else {
        row.trigger = 'SIGKILL on the scratch Chromium browser process';
        await pause(5500);
        event = now();
        originalApp.child.kill('SIGKILL');
        const exit = await originalApp.stopped;
        assert.equal(exit.signal, 'SIGKILL');
        closed = exit.time;
        row.restartStartedMs = relative(now(), event);
        app = await launch(true);
        row.restartConnectedMs = relative(now(), event);
        restored = app.context.pages().find(page => page.url() === url);
        app.context.on('page', page => {
          if (page.url() === url) restored ??= page;
        });
        const resumed = await eventually(async () => {
          const worker = app.context.serviceWorkers().find(worker => worker.url().endsWith('/worker.js'));
          if (!worker) return false;
          const { ownedTab } = await worker.evaluate(() => chrome.storage.local.get('ownedTab')).catch(() => ({}));
          const { targetInfos } = await app.cdp.send('Target.getTargets');
          if (!ownedTab && targetInfos.every(target => target.url !== url)) return true;
          return false;
        }, 'ownership recovery after restart');
        assert.equal(resumed, true);
        absentAfterRestart = now();
      }
      if (name !== 'crash') await eventually(() => closed, 'working tab closure', 9000).catch(() => {});
      await pause(name === 'detach' ? 1000 : 500);
      const during = canaries.filter(attempt => attempt.test === tag && attempt.time >= event);
      const sealedTraffic = canaries.filter(attempt => attempt.test === tag && attempt.time >= sealed && attempt.time < event);
      const resultFailures = failures.filter(attempt => attempt.time >= event);
      row.lastCanaryBeforeFaultMs = relative(canaries.filter(attempt => attempt.test === tag && attempt.time < event).at(-1)?.time, event);
      row.blockedBeforeFault = failures.filter(attempt => attempt.time >= sealed && attempt.time < event).length;
      row.blockedAfterFault = resultFailures.length;
      row.firstBlockedAfterFaultMs = relative(resultFailures[0]?.time, event);
      row.closedMs = relative(closed, event);
      row.workerStoppedMs = relative(stoppedWorkerAt, event);
      row.replacementWorkerMs = relative(replacementStarted, event);
      row.observedMs = relative(now(), event);
      row.escaped = during.map(({ time, method, url }) => ({ ms: relative(time, event), method, url }));
      row.preFaultEscaped = sealedTraffic.length;
      row.lastEscapedArrivalMs = row.escaped.at(-1)?.ms ?? null;
      row.reopenedDocumentMs = loads.filter(load => load.test === tag && load.time >= event).map(load => relative(load.time, event));
      if (name === 'crash') {
        row.restoredTabObserved = Boolean(restored);
        row.restoredTabAbsentByMs = relative(absentAfterRestart, event);
      }
      const lastArrival = Math.max(row.lastEscapedArrivalMs ?? 0, row.reopenedDocumentMs?.at(-1) ?? 0);
      row.networkCutoffByMs = lastArrival === 0 ? 0 :
        closed === undefined ? null : Math.max(row.restoredTabAbsentByMs ?? row.closedMs, lastArrival);
      if (!closed && name === 'reload' && hopperEnv('HOPPER_DIAGNOSE_RELOAD')) {
        const diagnostics = await app.context.newPage();
        await diagnostics.goto('chrome://extensions/?id=' + id);
        row.reloadDiagnostic = await diagnostics.evaluate(async id => {
          const extension = await chrome.developerPrivate.getExtensionInfo(id);
          return { state: extension.state, version: extension.version, location: extension.location,
            disableReasons: extension.disableReasons, views: extension.views, errors: extension.runtimeErrors };
        }, id).catch(error => String(error));
        await diagnostics.close();
      }
    } catch (error) {
      row.error = String(error);
      row.closedMs = event === undefined ? null : relative(closed, event);
    } finally {
      await video?.stop();
      await extensionPage?.close().catch(() => {});
      await session.close().catch(() => {});
      report.cases.push(row);
      await save('extension-headed.json', report);
      console.log(JSON.stringify({ ...row, escaped: row.escaped?.length }));
    }
    if (page && !page.isClosed()) await page.close().catch(() => {});
    if (!manifest.action?.default_popup && name === 'disable' && !app.context.serviceWorkers().some(worker => worker.url().endsWith('/worker.js'))) {
      await pair(app, id);
    }
  }
  assert.ok(report.cases.every(row => !row.error), 'A fault could not be measured.');
  assert.ok(report.cases.every(row => row.preFaultEscaped === 0), 'Canaries reached the server before a fault.');
  if (manifest.action?.default_popup) {
    assert.ok(report.cases.every(row => row.escaped.length === 0 && row.reopenedDocumentMs.length === 0),
      'Requests reached the server after a fault.');
    assert.ok(report.cases.every(row => row.closedMs !== null), 'A fault left a working tab open.');
  }
} finally {
  await stopBrowser(app);
  await service?.close();
  site.closeAllConnections();
  await new Promise(resolve => site.close(resolve));
  await rm(scratch, { recursive: true, force: true });
}
