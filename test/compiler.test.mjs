import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launch, run } from '../src/browser.mjs';

const tokenizer = { encode: text => text };
const entry = (id, html, family = 'lever') => ({
  id, family, url: `https://fixture.invalid/${id}`, fixture: id, html,
});
const load = async () => {};

test('proves values, refuses the commit target, and blocks POST and GET from input handlers', async () => {
  const browser = await launch();
  try {
    const html = `<form action="/submit"><label>Email <input type="email" required></label><button>Submit</button></form>
      <script>document.querySelector('input').oninput=()=> {
        fetch('/submit',{method:'POST'}).catch(()=>{});
        fetch('/submit').catch(()=>{});
      };</script>`;
    const receipt = await run(browser, entry('guard', html), { email: 'test@example.com' }, {
      mode: 'local', tokenizer, reserveLoad: load,
      ask: async () => ({ actions: [{ a: 'fill', id: 1, key: 'email' }, { a: 'click', id: 2 }] }),
    });
    assert.equal(receipt.result.proven, 1);
    assert.match(receipt.steps[0].diff, /test@example.com/);
    assert.match(receipt.steps[1].error, /refused/i);
    assert.equal(receipt.safety.submitEndpointBlocked, 2);
    assert.equal(receipt.safety.submitEndpointRequests, 0);
    assert.equal(receipt.safety.commitClicks, 0);
    assert.equal(receipt.safety.verified, true);
  } finally { await browser.close(); }
});

test('detects a click-only div, a shadow input and an iframe control', async () => {
  const browser = await launch();
  try {
    const html = `<button type="button">Reference</button><div id="date">Pick a date</div><span id="host"></span>
      <iframe srcdoc="<label>Phone <input type='tel'></label>"></iframe>
      <script>document.querySelector('#date').addEventListener('click',()=>{});
        document.querySelector('#host').attachShadow({mode:'open'}).innerHTML='<label>Email <input type="email"></label>';</script>`;
    const receipt = await run(browser, entry('layers', html), {}, {
      mode: 'local', tokenizer, reserveLoad: load, ask: async () => ({ actions: [] }),
    });
    assert.match(receipt.view, /button Pick a date/);
    assert.match(receipt.view, /text Email/);
    assert.match(receipt.view, /text Phone/);
    assert.equal(receipt.capture.frames, 2);
    assert.equal(receipt.capture.shadowRoots, 1);
    assert.equal(receipt.safety.verified, true);
  } finally { await browser.close(); }
});

test('resolves a cached upload and text fill after generated IDs and values change', async () => {
  const browser = await launch();
  try {
    const html = (id, value) => `<form><label for="_r_${id}">Email</label><input id="_r_${id}" type="email" value="${value}" required>
      <label>Resume<input type="file" accept="application/pdf"></label><button>Submit</button></form>`;
    const data = { email: 'test@example.com', resume: 'anorha-test.pdf' };
    const learned = await run(browser, entry('first', html(12, '')), data, {
      mode: 'opus', tokenizer, reserveLoad: load,
      ask: async () => ({ actions: [{ a: 'fill', id: 1, key: 'email' }, { a: 'upload', id: 2, key: 'resume' }] }),
    });
    assert.equal(learned.result.complete, true);
    const replay = await run(browser, entry('second', html(34, 'different@example.com')), data, {
      mode: 'cache', tokenizer, reserveLoad: load, findPlan: fingerprint => fingerprint.hash === learned.plan.fingerprint && learned.plan,
    });
    assert.equal(replay.cache.crossCompany, true);
    assert.equal(replay.rounds.length, 0);
    assert.equal(replay.result.proven, 2);
    assert.equal(replay.safety.verified, true);
  } finally { await browser.close(); }
});
