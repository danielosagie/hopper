import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { leadCsv } from '../src/lead-evidence.mjs';
import { visionBrowser } from '../src/vision-browser.mjs';
import { mapUrl, observeMap, pannedMapUrl, placeUrl } from '../src/vision-maps.mjs';
import { opusVision } from '../src/vision-model.mjs';
import { visionSession } from '../src/vision.mjs';

test('map state encodes typed searches, centers, zoom and pans', () => {
  const requested = { lat: 33.75, lon: -84.39, zoom: 12 };
  for (const url of ['https://earth.google.com/web/', 'https://www.google.com/maps', 'https://www.openstreetmap.org/']) {
    const encoded = mapUrl(url, requested);
    const actual = observeMap(encoded);
    assert.equal(actual.lat, requested.lat);
    assert.equal(actual.lon, requested.lon);
    assert.ok(Math.abs(actual.zoom - requested.zoom) < 0.001);
  }
  const start = mapUrl('https://www.openstreetmap.org/', requested);
  const panned = observeMap(pannedMapUrl(start, 100, 30));
  assert.ok(panned.lon < requested.lon);
  assert.ok(panned.lat > requested.lat);
  assert.equal(new URL(placeUrl('https://www.google.com/maps', 'Coffee & tea')).searchParams.get('q'), 'Coffee & tea');
});

test('canvas actions prefer DOM, ground a missing target and replay from an OCR anchor without a model', async () => {
  const url = 'https://canvas.invalid/';
  const html = `<!doctype html><meta charset="utf-8"><button onclick="statusLine.textContent='DOM opened'">Details</button>
    <canvas width="520" height="360" style="display:block"></canvas>
    <form action="/contact" method="post"><button>Send message</button></form><p id="statusLine"></p>
    <script>
      const canvas = document.querySelector('canvas');
      canvas.getContext('2d').fillText('Map marker', 150, 70);
      canvas.addEventListener('click', () => statusLine.textContent = 'Marker opened');
    </script>`;
  const browser = await visionBrowser({ offline: new Map([[url, html]]), viewport: { width: 550, height: 460 } });
  const directory = await mkdtemp(join(tmpdir(), 'fc-vision-test-'));
  try {
    const tab = await browser.tab();
    const v = visionSession(tab, { settleMs: 0,
      model: async ({ target, image, publicRead }) => {
        assert.equal(target, 'Map marker');
        assert.equal(publicRead, false);
        assert.ok(image.length > 100);
        return { x: 173, y: 100, reason: 'Canvas label' };
      },
      ocr: async () => [{ text: 'Map marker', box: [155, 90, 35, 20] }],
    });
    await v.open(url);
    assert.equal((await v.compile()).canvas, true);
    const dom = await v.act({ op: 'click', target: 'Details', check: { text: 'DOM opened' } });
    assert.equal(dom.action.by, 'dom');
    assert.equal(dom.modelCalls, 0);
    assert.equal(dom.check.pass, true);
    await assert.rejects(v.act({ op: 'click', target: 'Send message' }), /Protected control/);
    const skillPath = join(directory, 'skill.json');
    const first = await v.learn(url, [{ op: 'click', anchor: 'Map marker', offset: [1, 0], check: { text: 'Marker opened' } }], skillPath);
    assert.equal(first.pass, true);
    assert.equal(first.modelCalls, 1);
    assert.deepEqual(JSON.parse(await readFile(skillPath)).steps[0].offset, [1, 0]);
    const replayTab = await browser.tab();
    const warm = visionSession(replayTab, { settleMs: 0, ocr: async () => [{ text: 'Map marker', box: [155, 90, 35, 20] }] });
    const replay = await warm.replay(skillPath);
    assert.equal(replay.pass, true);
    assert.equal(replay.modelCalls, 0);
    assert.equal(replay.steps[0].action.by, 'ocr');
    await tab.close();
    await replayTab.close();
    assert.equal(browser.counts.writesReleased, 0);
  } finally {
    await browser.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('private captures fail before cloud invocation and CSV retains per-value proof', async () => {
  await assert.rejects(opusVision({ publicRead: false }), /public read-only screenshot/);
  const text = leadCsv([{ phone: { value: '+1 555 555 0100', url: 'https://example.test/', proof: 'Phone "display"' } }]);
  assert.match(text, /phone,phone_source,phone_proof/);
  assert.match(text, /"'\+1 555 555 0100","https:\/\/example.test\/","Phone ""display"""/);
});
