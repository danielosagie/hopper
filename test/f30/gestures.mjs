import assert from 'node:assert/strict';
import { visionBrowser } from '../../src/vision-browser.mjs';
import { visionSession } from '../../src/vision.mjs';

const url = 'https://www.openstreetmap.org/';
const html = `<meta name="viewport" content="width=device-width,user-scalable=yes">
  <h2>Map labels</h2><p id="status"></p><script>
  const statusLine = text => document.querySelector('#status').textContent = text;
  let touches = 0;
  document.addEventListener('wheel', () => statusLine('Wheel checked'));
  document.addEventListener('pointerdown', event => {
    if (event.pointerType === 'touch' && ++touches === 2) statusLine('Pinch checked');
  });
  visualViewport.addEventListener('resize', () => {
    if (visualViewport.scale !== 1) statusLine('Pinch checked');
  });
  </script>`;
const browser = await visionBrowser({ offline: new Map([[url, html]]), viewport: { width: 550, height: 460 } });
try {
  const tab = await browser.tab();
  const session = visionSession(tab, { settleMs: 200 });
  await session.open(url);
  for (const intent of [
    { op: 'flyTo', place: { lat: 33.75, lon: -84.39, zoom: 12 } },
    { op: 'zoom', level: 14 },
    { op: 'pan', dx: 20, dy: 10 },
    { op: 'wheel', dy: 200, check: { text: 'Wheel checked' } },
    { op: 'pinch', scale: 1.4, check: { text: 'Pinch checked' } },
    { op: 'readVisibleLabels', check: { text: 'Map labels' } },
  ]) {
    const result = await session.act(intent);
    assert.equal(result.check.pass, true);
    console.log(JSON.stringify(result));
  }
} finally { await browser.close(); }
