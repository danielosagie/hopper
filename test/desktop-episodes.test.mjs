import assert from 'node:assert/strict';
import { test } from 'node:test';
import { episodeBatch } from '../bench/episodes.mjs';
import { waitForWindow, windowMatches } from '../bench/desktop/container.mjs';
import { desktopCall, desktopTools, tool } from '../bench/desktop/tools.mjs';

test('desktop episodes start timing after reset and preserve screenshot attachments', async t => {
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
          return { instruction: 'Read the window', view: { window: params.task, view: '1 button Save' } };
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
      instruction: 'Read the window', view: { window, view: '1 button Save' },
    });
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
      async call() {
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
