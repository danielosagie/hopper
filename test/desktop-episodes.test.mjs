import assert from 'node:assert/strict';
import { test } from 'node:test';
import { episodeBatch } from '../bench/episodes.mjs';
import { waitForWindow, windowMatches } from '../bench/desktop/container.mjs';
import { donorSkills, learnedSkills, transferredSkills } from '../bench/desktop/skills.mjs';
import { desktopCall, desktopTools, tool } from '../bench/desktop/tools.mjs';

test('desktop episodes start timing after reset and expose visual labels alongside explicit screenshots', async t => {
  let clock = 100;
  const receipts = [];
  const windows = [10, 20];
  const image = Buffer.from('fixture image').toString('base64');
  const tools = [tool('bench_next', 'Reset desktop'), tool('bench_submit', 'Check desktop'), ...desktopTools];
  const batch = episodeBatch({
    episodes: windows.map(task => ({ task, path: new URL('..', import.meta.url), readCache: async () => null })),
    tools, signal: new AbortController().signal, prepare: async () => {}, limitMs: 1000,
    maxToolCalls: 3, clock: () => clock, clockAfterReset: true,
    worker: {
      available: () => true,
      async request(method, params) {
        if (method === 'next') {
          clock += 10000;
          const [text, ...images] = (await desktopCall({
            async call(operation, { window }) {
              if (operation === 'observe') return { window: params.task, title: 'GIMP', nodes: 0 };
              assert.equal(operation, 'screenshot');
              assert.equal(window, params.task);
              return { window, x: 5, y: 10, image, mimeType: 'image/jpeg' };
            },
          }, 'hopper_desktop_see', {}, { detect: async (_, id) => [{
            id: id('File', { x: 12, y: 20, width: 30, height: 15 }),
            role: 'vision', label: 'File', actions: ['click'], bounds: { x: 12, y: 20, width: 30, height: 15 },
          }] })).content;
          return { instruction: 'Read the window', view: JSON.parse(text.text), images };
        }
        if (method === 'submit') return { score: 1, cutoff: params.cutoff };
        if (method === 'discard') return;
        return desktopCall({
          async call(operation, { window }) {
            assert.equal(operation, 'screenshot');
            return { window, x: 5, y: 10, image, mimeType: 'image/jpeg' };
          },
        }, params.name, params.arguments);
      },
    },
    evaluate: async evaluation => ({ score: evaluation.score, evaluation }),
    record: async (_, receipt) => receipts.push(receipt),
  });
  t.after(() => batch.close());
  const call = (name, args) => batch.invoke({ name, arguments: args });
  for (const window of windows) {
    const next = await call('bench_next');
    assert.deepEqual(JSON.parse(next.content[0].text), {
      instruction: 'Read the window', view: { window, title: 'GIMP', nodes: 0, view: '1000000 vision File (click)',
        visual: { targets: [{ id: 1000000, label: 'File', bounds: { x: 12, y: 20, width: 30, height: 15 } }] } },
    });
    assert.equal(next.content.length, 1);
    clock += 50;
    const screenshot = await call('hopper_desktop_screenshot', { window });
    assert.deepEqual(JSON.parse(screenshot.content[0].text), { window, x: 5, y: 10 });
    assert.deepEqual(screenshot.content[1], { type: 'image', data: image, mimeType: 'image/jpeg' });
    clock += 50;
    await call('bench_submit');
  }
  assert.deepEqual(receipts.map(({ score, taskMs, toolCalls }) => [score, taskMs, toolCalls]), [[1, 100, 1], [1, 100, 1]]);
});

test('desktop setup waits for the document window after a splash screen', async () => {
  const launches = [
    ['libreoffice', 'LibreOffice 24.2', 'Workbook.xlsx - LibreOffice Calc'],
    ['gimp', 'GNU Image Manipulation Program', '[Picture] (imported) - GIMP'],
  ];
  for (const [app, splash, document] of launches) {
    const titles = [splash, document];
    const bridge = {
      async call(method, request, timeout) {
        assert.equal(method, 'observe');
        assert.deepEqual(request, { nativeOnly: true });
        assert.ok(timeout > 16000 && timeout <= 240000);
        assert.ok(titles.length);
        return { window: 2, title: titles.shift(), nodes: 0 };
      },
    };
    await waitForWindow(bridge, { app, args: ['/home/hopper/document'] });
    assert.equal(titles.length, 0);
  }
});

test('checker save finds the same LibreOffice document across title variants', () => {
  const save = { type: 'save-result', strict: true, title: 'results.docx - LibreOffice Writer',
    path: '/home/hopper/Desktop/results.docx' };
  assert.equal(windowMatches(save, 'results.docx - LibreOffice Writer'), true);
  assert.equal(windowMatches(save, 'results * — LibreOffice Writer'), true);
  assert.equal(windowMatches(save, 'results - LibreOffice Calc'), false);
  assert.equal(windowMatches(save, 'other-results.docx - LibreOffice Writer'), false);
  assert.equal(windowMatches(save, 'Untitled 1 - LibreOffice Writer'), false);
});

test('a desktop script stops before dispatching steps after a window transition', async () => {
  const bridge = {
    async call(method, request) {
      assert.equal(method, 'act');
      assert.equal(request.window, 4);
      assert.equal(request.id, 1);
      return { verified: true, window: 5 };
    },
  };
  const reply = await desktopCall(bridge, 'hopper_desktop_run', {
    window: 4, steps: [{ tool: 'act', op: 'click', id: 1 }, { tool: 'act', op: 'click', id: 2 }],
  });
  assert.deepEqual(JSON.parse(reply.content[0].text), {
    results: [{ verified: true, window: 5 }], verified: false, stopped: 'window changed',
  });
});

test('a warm Calc episode applies a workflow from a different task', async t => {
  const initialView = { app: 'soffice', window: 2, title: 'Donor.xlsx — LibreOffice Calc',
    detail: { source: 'uno', view: 'sheet "Donor" from A1', canSave: true } };
  const steps = [{ name: 'hopper_desktop_document',
    input: { window: 2, op: 'cells', cell: 'K8', values: [['old data']] },
    result: { source: 'uno', verified: true, window: 2 } }];
  const evaluation = { initialView, steps, check: { score: 1 } };
  evaluation.skills = learnedSkills(evaluation);
  const donor = { task: 'first', score: 1, evaluation };
  const candidates = donorSkills(donor);
  const recipient = { app: 'soffice.bin', window: 8, title: 'Recipient.ods - LibreOffice Calc',
    detail: { source: 'uno', view: 'sheet "Recipient" from A1', canSave: true } };
  assert.deepEqual(transferredSkills('first', recipient, candidates).skills, []);
  const [skill] = transferredSkills('second', recipient, candidates).skills;
  assert.equal(skill.name, 'edit-cells');
  assert.equal(skill.fromTask, 'first');
  assert.doesNotMatch(JSON.stringify(skill), /old data|K8/);

  const bridge = {
    async call(method, input) {
      assert.equal(method, 'document');
      assert.equal(input.op, 'cells');
      assert.equal(input.cell, 'B3:C3');
      assert.deepEqual(input.values, [[5, '=B3*2']]);
      return { verified: true, window: 8 };
    },
  };
  const batch = episodeBatch({
    episodes: [{ task: 'second', path: new URL('..', import.meta.url), readCache: async () => null }],
    tools: [tool('bench_next', 'Reset desktop'), tool('bench_submit', 'Check desktop'), ...desktopTools],
    signal: new AbortController().signal, prepare: async () => {}, limitMs: 1000, maxToolCalls: 2,
    worker: {
      available: () => true,
      async request(method, params) {
        if (method === 'next') return { instruction: 'Edit B3:C3', view: recipient, skills: [skill] };
        if (method === 'call') return desktopCall(bridge, params.name, params.arguments);
        if (method === 'submit') return { score: 1 };
      },
    },
    evaluate: async evaluation => ({ score: evaluation.score, evaluation }), record: async () => {},
  });
  t.after(() => batch.close());
  const next = await batch.invoke({ name: 'bench_next' });
  assert.match(JSON.parse(next.content[0].text).skills[0].steps.join(' '), /op cells/);
  const result = await batch.invoke({ name: 'hopper_desktop_document',
    arguments: { window: 8, op: 'cells', cell: 'B3:C3', values: [[5, '=B3*2']] } });
  assert.equal(JSON.parse(result.content[0].text).verified, true);
  assert.deepEqual(JSON.parse((await batch.invoke({ name: 'bench_submit' })).content[0].text), { score: 1 });
});

test('the skill gate requires document proof and a matching focused editor', () => {
  const initialView = { app: 'soffice', window: 2, title: 'Donor.xlsx - LibreOffice Calc',
    detail: { source: 'uno', view: 'sheet "Donor" from A1', canSave: true } };
  const steps = [
    { name: 'hopper_desktop_act', input: { op: 'click', id: 17, window: 2 },
      result: { dispatched: true, verified: true, window: 2 } },
    { name: 'hopper_desktop_run', input: { window: 2, steps: [{ tool: 'document', op: 'cells' }] },
      result: { verified: false, results: [{ source: 'uno', verified: true, window: 3 }] } },
    { name: 'hopper_desktop_document', input: { op: 'save', window: 2 },
      result: { source: 'uno', verified: true, window: 2 } },
  ];
  const evaluation = { initialView, steps, check: { score: 1 }, skills: [
    { name: 'use-controls' }, { name: 'edit-cells' }, { name: 'edit-save' },
  ] };
  assert.deepEqual(learnedSkills(evaluation).map(skill => skill.name), ['edit-save']);
  const [first, second] = ['first', 'second'].map(task => donorSkills({ task, score: 1, evaluation }));
  const candidates = [...first, ...second];
  const result = transferredSkills('third', initialView, candidates);
  assert.deepEqual(result.counts, { candidates: 6, unverified: 4, wrongState: 0, limit: 1, offered: 1 });
  for (const view of [
    { ...initialView, title: 'Format Cells' },
    { ...initialView, title: 'Document.odt - LibreOffice Writer', detail: { source: 'uno', view: 'paragraph styles Standard' } },
    { ...initialView, detail: { ...initialView.detail, canSave: false } },
    { ...initialView, detail: undefined },
  ]) {
    const { counts, skills } = transferredSkills('third', view, candidates);
    assert.equal(counts.wrongState, 2);
    assert.deepEqual(skills, []);
  }
});

test('visual actions recheck the crop and reject an ID from a previous revision', async () => {
  let revision = 1;
  let dispatched = 0;
  const window = 2;
  const box = { x: 112, y: 29, width: 22, height: 12 };
  const at = { x: 123, y: 35 };
  const bridge = {
    async call(method, request) {
      if (method === 'observe') return { window, revision, title: 'Canvas', nodes: 0 };
      if (method === 'screenshot') return { window, x: 10, y: 15, width: 300, height: 100 };
      assert.equal(method, 'act');
      assert.deepEqual(request, { window, op: 'click', at, revision });
      dispatched++;
      return { dispatched: true };
    },
  };
  const options = { detect: async (_, id) => [{ id: id('Draw', box), role: 'vision', label: 'Draw',
    actions: ['click'], bounds: box, at }] };
  const see = async () => JSON.parse((await desktopCall(bridge, 'hopper_desktop_see', {}, options)).content[0].text);
  const first = (await see()).visual.targets[0].id;
  await desktopCall(bridge, 'hopper_desktop_act', { window, id: first, op: 'click' }, options);
  assert.equal(dispatched, 1);
  revision++;
  const fresh = (await see()).visual.targets[0].id;
  assert.notEqual(first, fresh);
  const refused = await desktopCall(bridge, 'hopper_desktop_act', { window, id: first, op: 'click' }, options);
  assert.equal(refused.isError, true);
  assert.equal(dispatched, 1);
});
