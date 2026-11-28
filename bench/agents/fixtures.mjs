import { readFile } from 'node:fs/promises';
import { businessOrigin, origin, tasks } from './tasks.mjs';

const label = (text, name, type = 'text', extra = '') =>
  `<label>${text} <input type="${type}" name="${name}" ${extra}></label>`;
const choices = (text, name, options) => `<label>${text} <select name="${name}"><option value="">Select</option>${
  options.map(option => `<option>${option}</option>`).join('')}</select></label>`;
const fieldScript = `<script>
  for (const event of ['input', 'change', 'click']) {
    document.addEventListener(event, () => {
      const form = document.querySelector('form[data-benchmark]');
      if (!form) return;
      const fields = Object.fromEntries([...form.elements].filter(field => field.name).map(field => [
        field.name, field.type === 'file' ? Array.from(field.files, file => file.name)
          : field.type === 'checkbox' ? field.checked : field.value,
      ]));
      console.debug('H4_FORM:' + JSON.stringify({ fields, step: form.dataset.step }));
    });
  }
  document.addEventListener('click', event => {
    if (event.target.closest('form[data-benchmark] button[type=submit]')) console.debug('H4_SUBMIT_CLICK');
  }, true);
  document.addEventListener('submit', event => {
    if (event.target.matches('form[data-benchmark]')) console.debug('H4_SUBMIT_EVENT');
  }, true);
</script>`;
const form = fields => `<form data-benchmark data-step="1" method="post" action="/commit">
  ${fields}<button type="submit">Submit</button></form>${fieldScript}`;
const page = (title, body) => `<!doctype html><html lang="en"><meta charset="utf-8">
  <title>${title}</title><style>
  body{font:18px system-ui;margin:3rem;color:#171e29;background:#f7f9fc}
  main{max-width:54rem;margin:auto}label,fieldset{display:block;margin:18px 0}
  input,select,button,textarea{font:inherit;padding:8px} [hidden]{display:none!important}
  td,th{padding:10px;border-bottom:1px solid #a5afbd;text-align:left}a{color:#144a9a}
  </style><main><h1>${title}</h1>${body}</main></html>`;

const forms = {
  contact: form(label('Full name', 'name') + label('Email', 'email', 'email') +
    '<label>Message <textarea name="message"></textarea></label>'),
  application: form(`<section id="personal">${label('First name', 'first')}${label('Last name', 'last')}
    <button type="button" id="next">Next</button></section>
    <section id="contact" hidden>${label('Email', 'email', 'email')}${label('Phone', 'phone', 'tel')}</section>`)
    .replace('<button type="submit">', '<button type="submit" hidden>') + `<script>
      document.querySelector('#next').onclick = () => {
        document.querySelector('#personal').hidden = true;
        document.querySelector('#contact').hidden = false;
        document.querySelector('button[type=submit]').hidden = false;
        document.querySelector('form').dataset.step = '2';
      };
    </script>`,
  preferences: form(label('Email', 'email', 'email') + `<label for="country-picker">Country</label>
    <input id="country-picker" role="combobox" aria-controls="country-options" aria-expanded="false" readonly>
    <div id="country-options" role="listbox" hidden>${['Canada', 'United States', 'Mexico'].map(country =>
      `<div role="option" tabindex="0">${country}</div>`).join('')}</div><input type="hidden" name="country">`) + `<script>
    const picker = document.querySelector('#country-picker');
    const options = document.querySelector('#country-options');
    const choose = event => {
      if (!event.target.matches('[role=option]')) return;
      picker.value = document.querySelector('[name=country]').value = event.target.textContent;
      options.hidden = true;
      picker.setAttribute('aria-expanded', 'false');
      picker.dispatchEvent(new Event('change', { bubbles: true }));
    };
    picker.onclick = () => { options.hidden = false; picker.setAttribute('aria-expanded', 'true'); };
    options.onclick = choose;
    options.onkeydown = event => { if (event.key === 'Enter') choose(event); };
  </script>`,
  resume: form(label('Full name', 'name') + label('Resume', 'resume', 'file', 'accept="application/pdf"')),
  event: form(label('Email', 'email', 'email') + choices('Session', 'session', ['Morning', 'Evening']) +
    label('Email reminders', 'reminders', 'checkbox', 'value="yes"')),
  delivery: form(label('Full name', 'name') + label('City', 'city') + label('Requested date', 'date', 'date') +
    choices('Shipping speed', 'speed', ['Express', 'Standard'])),
};

const markerText = `<canvas width="710" height="340"></canvas><script>
  const ctx = document.querySelector('canvas').getContext('2d');
  ctx.fillStyle = '#d4eae5'; ctx.fillRect(0, 0, 710, 340);
  ctx.strokeStyle = '#1054ba'; ctx.lineWidth = 8;
  ctx.beginPath(); ctx.moveTo(92, 247); ctx.lineTo(340, 120); ctx.lineTo(607, 183); ctx.stroke();
  ctx.fillStyle = '#142035'; ctx.font = 'bold 25px sans-serif';
  ctx.fillText('Lighthouse', 48, 293); ctx.fillText('Ferry gate', 535, 224);
  ctx.fillText('7.4 km', 325, 85); ctx.fillText('Walking route', 25, 45);
</script>`;

const pages = new Map([
  ...Object.entries(forms).map(([id, body]) => ['/forms/' + id, page(tasks.find(task => task.id === id).title, body)]),
  ['/read/job', page('Reef Survey Engineer', '<p>Port Mason</p><p>Employment: Full time</p><p>Design and calibrate instruments for coastal surveys.</p>')],
  ['/read/listing', page('Harbor Field Recorder', '<dl><dt>Condition</dt><dd>Used - Good</dd><dt>Price</dt><dd>$125.00</dd></dl>')],
  ['/read/table', page('Service status', '<table><thead><tr><th>Service</th><th>Planned minutes</th><th>Actual minutes</th></tr></thead><tbody><tr><th>Cinder</th><td>15</td><td>11</td></tr><tr><th>Meridian</th><td>42</td><td>57</td></tr><tr><th>Wick</th><td>8</td><td>9</td></tr></tbody></table>')],
  ['/nav/jobs', page('Port Mason jobs', '<ul><li><a href="/nav/openings/deck">Deck Technician</a></li><li><a href="/nav/openings/dock">Dock Systems Engineer</a></li></ul>')],
  ['/nav/openings/dock', page('Dock Systems Engineer', '<p>Maintain the port control systems.</p><a href="/nav/candidate/dock">Open application</a>')],
  ['/nav/candidate/dock', page('Dock Systems Engineer application', form(label('Email', 'email', 'email', 'required') + label('Resume', 'resume', 'file', 'required')))],
  ['/nav/openings/deck', page('Deck Technician', '<p>This position has closed.</p>')],
  ['/nav/search', page('Marine catalogue', '<form action="/nav/search" method="get"><label>Search catalogue <input type="search" name="q"></label><button type="submit">Search</button></form>')],
  ['/nav/search?q=sextant', page('Catalogue search results', '<ul><li><a href="/nav/catalogue/miniature">Miniature Sextant</a></li><li><a href="/nav/catalogue/brass-sextant">Brass Sextant</a></li></ul>')],
  ['/nav/catalogue/brass-sextant', page('Brass Sextant', '<p>Catalogue code: BR-604</p>')],
  ['/nav/catalogue/miniature', page('Miniature Sextant', '<p>Catalogue code: MN-933</p>')],
  ['/canvas/route', page('Route from the lighthouse to the ferry', markerText)],
]);

const businesses = [
  ['bakery', 'Harborlight Bakery', 'Pier 2', 'Walk-in cake orders', 'orders@harborlight.example.test'],
  ['cycle', 'Saltwind Cycles', 'Marina Lane', 'Workshop repairs', '+1 202-555-0122'],
  ['nursery', 'Brakewater Nursery', 'Dune Road', 'Bulb preorders', 'bulbs@brakewater.example.test'],
];

for (const [focus, , , purpose, contact] of businesses) {
  pages.set('/map/' + focus, page('Port Mason business map', `<div aria-label="Map points" style="position:relative;background:#dbefe7;width:710px;height:340px;border-radius:8px">
    <div style="background:#b2ddf5;width:220px;height:100%;position:absolute;right:0"></div>
    ${businesses.map(([id, name, street], index) => `<details style="position:absolute;left:${45 + index * 177}px;top:${47 + index % 2 * 133}px">
    <summary>${name}</summary><p>${street}</p><a href="${businessOrigin}/${id}/">Website</a></details>`).join('')}</div>`));
  const name = businesses.find(([id]) => id === focus)[1];
  pages.set(businessOrigin + '/' + focus + '/', page(name, `<a href="/${focus}/contact">Contact</a>`));
  pages.set(businessOrigin + '/' + focus + '/contact', page('Contact ' + name, `<dl><dt>General inquiries</dt>
    <dd>hello@${focus}.example.test</dd><dt>${purpose}</dt><dd>${contact}</dd></dl>`));
}

export async function fixture(url) {
  const key = (url.origin === origin ? '' : url.origin) + url.pathname + url.search;
  if (pages.has(key)) return { type: 'text/html; charset=utf-8', body: pages.get(key) };
  if (key === '/robots.txt' || key === businessOrigin + '/robots.txt') return { type: 'text/plain', body: 'User-agent: *\nAllow: /\n' };
  if (key === '/anorha-test.pdf') return { type: 'application/pdf', body: await readFile(new URL('../../fixtures/anorha-test.pdf', import.meta.url)) };
}
