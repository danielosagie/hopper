import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { Bridge, docker, guest, ms, now, resources, startContainer, waitForWindow } from './container.mjs';

const image = process.argv[2] ?? 'hopper-b3:local';
const base = '/opt/hopper/bench/desktop/';
const runs = [];
const name = 'hopper-b3-smoke-' + randomUUID().slice(0, 12);
const receipt = { image: await docker('image', 'inspect', '--format', '{{.Id}}', image), runs };
let bridge;
const see = args => bridge.call('observe', { nativeOnly: true, ...args });
const idFor = (view, name) => Number(view.view.split('\n').find(line => line.includes(name))?.split(' ')[0]);
async function until(check, observe = see) {
  const deadline = now() + 16000;
  let view;
  do {
    view = await observe();
    if (check(view)) return view;
    await delay(60);
  } while (now() < deadline);
  throw Error('The expected fixture observation did not appear. ' +
    JSON.stringify({ title: view?.title, app: view?.app, source: view?.detail?.source, error: view?.detailError ?? view?.error }));
}

try {
  const row = { startMs: await startContainer(image, name) };
  bridge = new Bridge(name);
  row.idleContainer = await resources(name);
  await guest(name, 'touch', '/tmp/hopper-fixture-pulse');
  await docker('exec', '-d', name, 'bash', '-c',
    'export DBUS_SESSION_BUS_ADDRESS="$(cat /run/desktop/bus)"; exec /usr/bin/python3 "$1"', 'fixture', base + 'gtk-fixture.py');
  await waitForWindow(bridge);
  let view = await until(view => view.title === 'Hopper desktop fixture' && view.nodes > 0);
  assert.match(view.view, /Fixture entry/);
  assert.match(view.view, /Fixture level/);
  assert.match(view.view, /Fixture checkbox/);
  const window = view.window;
  const entry = idFor(view, 'Fixture entry');
  const slider = idFor(view, 'Fixture level');
  const toggle = idFor(view, 'Fixture checkbox');
  const dialog = idFor(view, 'Create dialog');
  const screenshot = await bridge.call('screenshot', { window });
  assert.equal(screenshot.mimeType, 'image/jpeg');
  assert.ok(screenshot.width > 0 && screenshot.height > 0);
  assert.equal(Buffer.from(screenshot.image, 'base64').subarray(0, 2).toString('hex'), 'ffd8');
  const initial = await bridge.call('metrics');
  const act = async (op, id, args) => {
    const result = await bridge.call('act', { window, op, id, ...args });
    assert.equal(result.verified, true, JSON.stringify(result));
    return result;
  };
  const fill = await act('fill', entry, { value: 'Observed edit' });
  assert.equal(fill.method, 'atspi-text');
  const set = await act('set', slider, { value: 42 });
  assert.equal(set.method, 'atspi-value');
  const click = await act('click', toggle);
  assert.equal(click.method, 'atspi-action');
  const diff = await see({ since: view.revision });
  assert.ok(diff.diff.length > 0);
  assert.ok(diff.diff.some(event => event.upsert.some(item => item.id === entry && item.text === 'Observed edit')));
  assert.ok(diff.diff.some(event => event.upsert.some(item => item.id === slider && item.value === 42)));
  assert.ok(diff.diff.some(event => event.upsert.some(item => item.id === toggle && item.states.includes('checked'))));
  await act('click', dialog, { expect: { title: 'Hopper fixture dialog' } });
  view = await until(view => view.title === 'Hopper fixture dialog' && view.nodes > 0);
  assert.notEqual(view.window, window);
  assert.equal((await bridge.call('act', { window, op: 'click', id: toggle })).verified, false);
  assert.ok((await bridge.call('screenshot', { window })).error);
  const closed = await bridge.call('act', { window: view.window, op: 'click', id: idFor(view, 'Close dialog'),
    expect: { title: 'Hopper desktop fixture' } });
  assert.equal(closed.verified, true, JSON.stringify(closed));
  view = await until(view => view.title === 'Hopper desktop fixture' && view.nodes > 0);
  assert.equal(idFor(view, 'Fixture checkbox'), toggle);
  const plan = await bridge.call('skill_save', { name: 'fixture', steps: ['Click the checkbox.'] });
  assert.ok(plan.windowFingerprint);
  assert.deepEqual((await bridge.call('skill_get', { name: 'fixture' })).steps, plan.steps);
  let files = await bridge.call('files', { path: '.' });
  assert.equal(files.source, 'fs');
  files = await bridge.call('files', { path: '/etc' });
  assert.ok(files.error);

  // Leave the fixture clock running while the observer processes independent changes.
  await delay(2500);
  row.observer = await bridge.call('metrics');
  row.observerStart = initial;
  row.activeContainer = await resources(name);
  row.verifiedActions = [fill, set, click, closed];
  runs.push(row);

  await docker('exec', '-d', name, base + 'launch.sh', 'terminal');
  view = await until(view => view.title === 'Hopper terminal');
  const rich = await until(view => view.detail?.source === 'pty', () => bridge.call('observe'));
  assert.equal(rich.detail?.source, 'pty', JSON.stringify(rich));
  row.terminal = { app: view.app, observeMs: rich.observeMs };
  if (process.argv.includes('--apps')) {
    await guest(name, 'bash', '-c', 'printf "<title>Hopper CDP fixture</title><main><button>Fixture button</button></main>" > /home/hopper/hopper-cdp.html');
    await docker('exec', '-d', name, base + 'launch.sh', 'chrome', 'file:///home/hopper/hopper-cdp.html');
    await until(view => view.title.includes('Hopper CDP fixture'));
    const browser = await until(view => view.detail?.source === 'cdp', () => bridge.call('observe'));
    assert.equal(browser.detail?.source, 'cdp', JSON.stringify(browser).slice(0, 1500));
    assert.match(browser.detail.view, /Fixture button/);
    row.chrome = { observeMs: browser.observeMs };
    await guest(name, 'bash', '-c', 'printf "UNO fixture" > /home/hopper/uno-fixture.txt');
    await docker('exec', '-d', name, base + 'launch.sh', 'libreoffice', '--writer', '/home/hopper/uno-fixture.txt');
    await until(view => view.title.includes('uno-fixture'));
    const writer = await until(view => view.detail?.source === 'uno', () => bridge.call('observe'));
    assert.equal(writer.detail?.source, 'uno', JSON.stringify(writer).slice(0, 1500));
    assert.match(writer.detail.view, /UNO fixture/);
    row.writer = { observeMs: writer.observeMs };
  }
} finally {
  bridge?.close();
  const reset = now();
  if (await docker('rm', '-f', name).then(() => true, () => false) && runs.length) runs[0].resetMs = ms(reset);
  process.stdout.write(JSON.stringify(receipt, null, 2) + '\n');
}
