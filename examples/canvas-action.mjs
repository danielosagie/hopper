// Click a marker drawn on a canvas and verify the resulting status text.
import { visionBrowser } from '../src/vision-browser.mjs';
import { visionSession } from '../src/vision.mjs';

const url = 'https://canvas.invalid/';
const html = `<!doctype html><canvas width="320" height="200"></canvas><p id="status"></p>
  <script>
    const canvas = document.querySelector('canvas');
    const ctx = canvas.getContext('2d');
    ctx.fillRect(80, 50, 80, 40);
    canvas.onclick = ({offsetX, offsetY}) => {
      if (offsetX >= 80 && offsetX <= 160 && offsetY >= 50 && offsetY <= 90)
        document.querySelector('#status').textContent = 'Marker opened';
    };
  </script>`;
const browser = await visionBrowser({ offline: new Map([[url, html]]) });
try {
  const view = visionSession(await browser.tab(), { ocr: null });
  await view.open(url);
  const result = await view.act({ op: 'click', at: { x: 118, y: 76 }, check: { text: 'Marker opened' } });
  if (!result.check.pass) throw Error('The marker did not open.');
  console.log(JSON.stringify(result.check));
} finally {
  await browser.close();
}
