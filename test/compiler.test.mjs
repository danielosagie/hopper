import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyCache, launch, remember, run } from '../src/browser.mjs';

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
      ask: async () => assert.fail('Email should bind by rule'),
    });
    assert.equal(receipt.result.proven, 1);
    assert.equal(receipt.steps.length, 1);
    assert.equal(receipt.steps[0].onPage, 'test@example.com');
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
      mode: 'local', tokenizer, reserveLoad: load, ask: async () => ({ bindings: {} }),
    });
    assert.match(receipt.view, /button Pick a date/);
    assert.match(receipt.view, /text Email/);
    assert.match(receipt.view, /text Phone/);
    assert.equal(receipt.capture.frames, 2);
    assert.equal(receipt.coverage.find(field => field.key === 'phone')?.noRole, false);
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
    const learned = await run(browser, { ...entry('first', html(12, '')), company: 'First' }, data, {
      mode: 'opus', tokenizer, reserveLoad: load,
      ask: async () => assert.fail('Contact fields should bind by rule'),
    });
    assert.equal(learned.result.suppliedComplete, true);
    const cache = emptyCache();
    remember(cache, learned.plan);
    const replay = await run(browser, { ...entry('second', html(34, 'different@example.com')), company: 'Second' }, data, {
      mode: 'cache', tokenizer, reserveLoad: load, cache,
    });
    assert.equal(replay.cache.crossCompany, true);
    assert.equal(replay.rounds.length, 0);
    assert.equal(replay.result.proven, 2);
    assert.equal(replay.safety.verified, true);
  } finally { await browser.close(); }
});

test('replays duplicate fields at their structural position', async () => {
  const browser = await launch();
  try {
    const site = id => entry(id, '<label>Email<input name="email"></label><label>Email<input name="email"></label>');
    const data = { email: 'test@example.com' };
    const learned = await run(browser, site('duplicate-learn'), data, {
      mode: 'opus', tokenizer, reserveLoad: load, ask: async () => ({ actions: [
        { a: 'fill', id: 1, key: 'email' }, { a: 'fill', id: 2, key: 'email' },
      ] }),
    });
    assert.equal(learned.result.proven, 2);
    const cache = emptyCache();
    remember(cache, learned.plan);
    const replay = await run(browser, site('duplicate-replay'), data, {
      mode: 'cache', tokenizer, reserveLoad: load, cache,
    });
    assert.deepEqual(replay.steps.map(step => step.id), [1, 2]);
    assert.equal(replay.result.proven, 2);
  } finally { await browser.close(); }
});

test('preserves the literal label of a picker beside a changed value', async () => {
  const browser = await launch();
  try {
    const html = `<style>label{display:block;margin:3px}</style><label role="combobox" aria-expanded="false" id="_r_1">Category<span></span></label>
      <label role="combobox" aria-expanded="false" id="_r_2">Condition<span></span></label>
      <label>First name<input name="first_name"></label>
      <script>
      for(const label of document.querySelectorAll('[role=combobox]')) label.onclick=()=>{
        const list=document.createElement('div');list.role='listbox';
        for(const value of (label.id==='_r_1'?['A','B']:['Yes','No'])){
          const option=document.createElement('div');option.role='option';option.textContent=value;
          option.onclick=()=>{label.querySelector('span').textContent=' '+value;list.remove();};
          list.append(option);
        }
        document.body.append(list);
      };
      </script>`;
    const data = { first: 'Anorha', category: 'A', condition: 'Yes' };
    const cache = emptyCache();
    const recipes = new Map();
    const learned = await run(browser, entry('picker-learn', html), data, {
      mode: 'opus', tokenizer, reserveLoad: load, recipes, cache,
      ask: async () => assert.fail('Listing values should bind by rule'),
    });
    assert.equal(learned.result.proven, 3);
    assert.equal(learned.steps[0].op, 'choose');
    remember(cache, learned.plan);
    const replay = await run(browser, entry('picker-replay', html), { ...data, category: 'B', condition: 'No' }, {
      mode: 'cache', tokenizer, reserveLoad: load, recipes, cache,
    });
    assert.equal(replay.result.proven, 3);
    assert.equal(replay.steps[0].recipe.reused, true);
    assert.equal(replay.steps[0].onPage, 'B');
    assert.equal(replay.steps[1].onPage, 'No');
  } finally { await browser.close(); }
});

test('ignores a verification widget beside a usable form and binds only the remaining question', async () => {
  const browser = await launch();
  try {
    const html = `<form><label>Email <input type="email" required></label>
      <label>Why this company? <textarea required></textarea></label>
      <div class="g-recaptcha" data-sitekey="fixture"><label>Verify you are human <input type="checkbox" required></label></div>
      <button>Submit</button></form>`;
    let calls = 0;
    const receipt = await run(browser, entry('captcha-badge', html), { email: 'test@example.com', consent: true }, {
      mode: 'local', tokenizer, reserveLoad: load, ask: async (input, schema) => {
        calls++;
        assert.doesNotMatch(input, /Verify you are human/);
        assert.equal(schema.required.length, 1);
        return { bindings: { [schema.required[0]]: { 'needs-answer': 'Why this company?' } } };
      },
    });
    assert.equal(calls, 1);
    assert.equal(receipt.gate, null);
    assert.equal(receipt.result.suppliedComplete, true);
    assert.deepEqual(receipt.needs, ['Why this company?']);
    assert.equal(receipt.steps.length, 1);
    assert.equal(receipt.safety.verified, true);
    const gated = await run(browser, entry('challenge-screen', '<title>Just a moment</title><main id="challenge-stage">Verify you are human<input type=checkbox></main>'), {}, {
      mode: 'local', tokenizer, reserveLoad: load, ask: async () => assert.fail('Challenge has no form'),
    });
    assert.equal(gated.gate, 'human verification gate');
    assert.equal(gated.steps.length, 0);
  } finally { await browser.close(); }
});

test('reuses applicant bindings across companies with different screening questions', async () => {
  const browser = await launch();
  try {
    const cache = emptyCache();
    const data = { email: 'test@example.com', resume: 'anorha-test.pdf' };
    const html = question => `<form><label>Email<input type=email required></label>
      <label>Resume<input type=file required></label><label>${question}<input required></label></form>`;
    for (const company of ['First', 'Second']) {
      const question = `Why ${company}?`;
      const receipt = await run(browser, { ...entry(company, html(question)), company }, data, {
        mode: 'local', tokenizer, reserveLoad: load, cache, ask: async (_, { required: [id] }) =>
          ({ bindings: { [id]: { 'needs-answer': question } } }),
      });
      assert.equal(receipt.cache.whole, false);
      assert.equal(receipt.cache.crossCompany, company === 'Second');
      assert.equal(receipt.result.proven, 2);
      assert.deepEqual(receipt.needs, [question]);
      remember(cache, receipt.plan);
    }
  } finally { await browser.close(); }
});
