import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { MacSource } from '../src/desktop/macos.mjs';
import { DesktopSession } from '../src/desktop/session.mjs';
import { desktopCall, desktopToolReply, withDesktopTools } from '../src/desktop/tools.mjs';

const sample = JSON.parse(await readFile(new URL('fixtures/desktop/macos-ax-recording.json', import.meta.url)));
const bounds = { x: 100, y: 200, width: 600, height: 400 };

test('AX recording compiles editable controls and retains their IDs when reordered', async () => {
  const fixture = structuredClone(sample);
  const backend = new MacSource({ call: async (method, args) => {
    if (method === 'observe') return fixture;
    assert.equal(method, 'act');
    assert.equal(args.token, 'message-v2');
    assert.equal(args.expect.token, 'message-v2');
    return { verified: true, method: 'ax-value', proof: args.value };
  } });
  const session = new DesktopSession(backend);
  const original = await session.see();
  const id = Number(original.view.match(/^(\d+) textarea Message:/m)[1]);
  assert.match(original.view, /edit Name: = "John" \(fill\)/);
  assert.doesNotMatch(original.view, / group /);

  const groups = fixture.tree[0].children;
  const message = groups.pop();
  message.children[1].token = 'message-v2';
  message.children[1].value = 'updated';
  fixture.tree[0].children = [message, groups[1], groups[0]];
  fixture.revision++;
  assert.match((await session.see({ since: 1 })).diff, new RegExp('^' + id + ' textarea Message:', 'm'));
  const proof = await desktopCall(session, 'hopper_act', { target: 'desktop', window: original.window,
    id, op: 'fill', value: 'final', expect: { id, value: 'final' } });
  assert.deepEqual(proof, { verified: true, method: 'ax-value', proof: 'final' });
});

test('AX window recording keeps the window bounds and collapses empty wrappers', async () => {
  const snapshot = JSON.parse(await readFile(new URL('fixtures/desktop/macos-ax-window.json', import.meta.url)));
  const backend = new MacSource({ call: async () => snapshot });
  const view = await new DesktopSession(backend).see();
  assert.equal(view.title, 'Untitled');
  assert.deepEqual(view.bounds, { x: 214, y: 119, width: 586, height: 476 });
  assert.equal(view.view, '');
});

test('identical AX controls keep their own numbers when their order changes', async () => {
  const [first, second] = ['earlier', 'later'].map(token => ({ token, role: 'AXButton', title: 'Remove', actions: ['AXPress'] }));
  const snapshot = { window: 'one', revision: 1, bounds, tree: [first, second] };
  const backend = new MacSource({ call: async (method, args) => {
    if (method === 'observe') return snapshot;
    return { token: args.token };
  } });
  const session = new DesktopSession(backend);
  assert.match((await session.see()).view, /^1 button Remove/);
  snapshot.tree.reverse();
  snapshot.revision++;
  assert.match((await session.see()).view, /^2 button Remove/);
  assert.deepEqual(await session.act({ window: 'one', id: 1, op: 'click' }), { token: first.token });
});

test('desktop view prunes controls outside the window and merges bounded vision points', async () => {
  const raw = { window: 'one', revision: 1, bounds, tree: [{
    role: 'pane', children: [
      { role: 'button', automationId: 'hidden', name: 'Invisible', hidden: true, actions: ['click'] },
      { role: 'button', name: 'Offscreen', bounds: { x: 10, y: 10, width: 10, height: 20 }, actions: ['click'] },
      { role: 'image', name: 'Decoration' },
      { role: 'canvas', name: 'Drawing', bounds: { x: 110, y: 220, width: 500, height: 380 } },
    ],
  }] };
  const desktop = new DesktopSession({
    observe: async () => raw,
    screenshot: async (window, region) => ({ window, ...region, image: 'YQ==' }),
    act: async args => ({ fallback: true, ...args }),
  }, { mode: 'hybrid' });
  const observed = await desktop.see();
  assert.equal(observed.view, '1 canvas Drawing');
  assert.equal(observed.regions[0].bounds.width, 500);
  const crop = await desktop.point({ window: 'one', label: 'Blue shape', id: 1 });
  assert.equal(crop.width, 480);
  assert.equal(crop.height, 360);
  await assert.rejects(desktop.point({ window: 'one', label: 'Blue shape', id: 1, at: { x: 480, y: 100 } }), /outside/);
  const point = await desktop.point({ window: 'one', label: 'Blue shape', id: 1, at: { x: 10, y: 20 } });
  assert.match((await desktop.see()).view, /2 vision Blue shape/);
  assert.deepEqual((await desktop.act({ window: 'one', id: point.id, op: 'click' })).at, { x: 120, y: 240 });
  raw.revision++;
  await assert.rejects(desktop.act({ window: 'one', id: point.id, op: 'click' }), /no longer visible/);
  await assert.rejects(desktop.act({ window: 'two', op: 'click', id: 1 }), /Refresh/);
});

test('screenshot-only simulation does not fetch the accessibility tree', async () => {
  const desktop = new DesktopSession({
    observe: async () => { throw Error('Unexpected tree read'); },
    screenshot: async () => ({ window: 'one', image: 'AA==' }),
    act: async args => args,
  }, { mode: 'screen' });
  assert.equal((await desktop.see()).image, 'AA==');
  assert.deepEqual(await desktop.act({ op: 'click', window: 'one', at: { x: 1, y: 2 } }),
    { op: 'click', window: 'one', at: { x: 1, y: 2 } });
  await assert.rejects(desktop.act({ op: 'click', window: 'one', id: 1 }), /coordinates/);
  const browserPoint = { name: 'hopper_point', inputSchema: { type: 'object', required: ['sessionId', 'target'] } };
  assert.equal(withDesktopTools([browserPoint])[0].inputSchema.anyOf[0], browserPoint.inputSchema);
});

test('redrawn duplicate controls resolve by position and completion checks the current value', async () => {
  const edit = (token, x, value) => ({ token, role: 'edit', name: 'Item', value, actions: ['fill'],
    bounds: { x, y: 210, width: 40, height: 22 } });
  const raw = { window: 'one', bounds, revision: 1, tree: [edit('a', 120, 'A'), edit('b', 200, 'B')] };
  const session = new DesktopSession({
    observe: async () => raw,
    act: async args => ({ token: args.token }),
  });
  await session.see();
  raw.tree = [edit('b2', 200, 'changed'), edit('a2', 120, 'A')];
  raw.revision++;
  const rejected = await desktopToolReply(session, 'hopper_act', { window: 'one', id: 2, op: 'click' });
  const recovery = JSON.parse(rejected.content[0].text);
  assert.equal(recovery.recover.arguments.op, 'fill');
  assert.equal(recovery.recover.arguments.id, 2);
  assert.deepEqual(await session.act({ window: 'one', id: 2, op: 'fill', value: 'B' }), { token: 'b2' });
  assert.equal((await session.done({ window: 'one', expect: [{ id: 2, value: 'B' }] })).status, 'unknown');
  assert.equal((await session.done({ window: 'one', expect: [{ id: 2, value: 'changed' }] })).status, 'done');
});
