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
      <label>Resume<input type="file" accept="application/pdf" onchange="this.nextElementSibling.textContent=this.files[0].name"><span></span></label><button>Submit</button></form>`;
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
      <label>Resume<input type=file required onchange="this.nextElementSibling.textContent=this.files[0].name"><span></span></label><label>${question}<input required></label></form>`;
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

test('Select2 opens on mouse down, searches its new list, and reads the backing select', async () => {
  const browser = await launch();
  try {
    const html = `<style>.select2-selection{display:block;min-height:20px}</style>
      <select class="js-example-basic-single select2-hidden-accessible" style="display:none">
        <option>Alaska</option><option>California</option>
      </select>
      <span class="select2"><span class="select2-selection" role="combobox" aria-expanded="false">Alaska</span></span>
      <script>
      const opener=document.querySelector('[role=combobox]');
      opener.onmousedown=event=>{
        if(event.which!==1)return;
        opener.setAttribute('aria-expanded','true');
        const popup=document.createElement('div');
        popup.innerHTML='<input class="select2-search__field" type="search"><ul id="results" role="listbox"></ul>';
        document.body.append(popup);
        const search=popup.querySelector('input'), results=popup.querySelector('ul');
        opener.setAttribute('aria-controls','results');
        search.oninput=()=>{
          const option=document.createElement('li');
          option.role='option';option.textContent=search.value;
          option.onmouseup=()=>{
            document.querySelector('select').value=option.textContent;
            opener.textContent=option.textContent;opener.setAttribute('aria-expanded','false');popup.remove();
          };
          results.replaceChildren(option);
        };
      };
      </script>`;
    const result = await run(browser, entry('custom-select2', html, 'custom'), { state: 'California' }, {
      mode: 'local', tokenizer, reserveLoad: load, ask: async () => assert.fail('State should bind by rule'),
    });
    assert.equal(result.steps[0]?.error, undefined);
    assert.equal(result.result?.proven, 1, JSON.stringify({ error: result.error, gate: result.gate,
      view: result.view, steps: result.steps, fields: result.fields }));
    assert.equal(result.steps[0].recipe.search, true);
    assert.equal(result.steps[0].recipe.family, 'Select2');
    assert.equal(result.safety.verified, true);
  } finally { await browser.close(); }
});

test('opens a Greenhouse flyout and groups a screening checkbox list into one exact question', async () => {
  const browser = await launch();
  try {
    const question = 'Please select the countries where you have held a role. *';
    const html = `<style>[role=combobox]{min-height:20px}</style><form><label>Email <input type="email" required></label>
      <label id="authorization">Are you authorized to work in the United States? *</label>
      <div><div><div role="combobox" aria-labelledby="authorization" aria-expanded="false"><span></span></div></div>
        <div><button type=button>Toggle flyout</button></div></div>
      <fieldset><legend>${question}</legend>
        <label><input type=checkbox aria-required=true>Australia</label>
        <label><input type=checkbox aria-required=true>Canada</label>
      </fieldset><button type=submit>Submit</button></form>
      <script>
      const open=document.querySelector('button[type=button]'), field=document.querySelector('[role=combobox]');
      open.onclick=()=>{
        field.setAttribute('aria-expanded','true');
        const list=document.createElement('div');list.role='listbox';
        for(const text of ['Yes','No']){
          const option=document.createElement('div');option.role='option';option.textContent=text;
          option.onclick=()=>{field.querySelector('span').textContent=text;field.setAttribute('aria-expanded','false');list.remove()};
          list.append(option);
        }
        document.body.append(list);
      };
      </script>`;
    const result = await run(browser, entry('greenhouse-flyout', html, 'greenhouse'),
      { email: 'test@example.com', authorized: 'Yes', country: 'United States' }, {
        mode: 'local', tokenizer, reserveLoad: load, ask: async (input, { required: [id] }) => {
          assert.match(input, /Please select the countries where you have held a role/);
          return { bindings: { [id]: 'needs-answer: ' + question } };
        },
      });
    assert.equal(result.result?.proven, 2, JSON.stringify({ error: result.error, gate: result.gate,
      view: result.view, steps: result.steps, fields: result.fields }));
    assert.equal(result.needDetails[0].question, question);
    assert.deepEqual(result.needDetails[0].options, ['Australia', 'Canada']);
    assert.equal(result.steps[1].recipe.family, 'Greenhouse');
    assert.equal(result.safety.verified, true);
  } finally { await browser.close(); }
});

test('stops at an account form even when the email input is observable', async () => {
  const browser = await launch();
  try {
    const html = '<h1>Sign in to apply</h1><label>Email<input type=email></label><label>Password<input type=password></label>';
    const result = await run(browser, entry('login-wall', html), { email: 'test@example.com' }, {
      mode: 'local', tokenizer, reserveLoad: load, ask: async () => assert.fail('An account wall must stop'),
    });
    assert.equal(result.gate, 'account gate');
    assert.equal(result.steps.length, 0);
    assert.equal(result.safety.verified, true);
  } finally { await browser.close(); }
});

test('opens a react-select input with a verified ArrowDown and proves the selected label', async () => {
  const browser = await launch();
  try {
    const html = `<form><label for="country">Country *</label><div class="select__control">
      <input id="country" role="combobox" class="select__input" aria-expanded="false" required>
      <span class="select__single-value"></span></div><button>Submit</button></form>
      <script>
      const input=document.querySelector('input');
      input.addEventListener('keydown',event=>{
        if(!event.isTrusted||event.key!=='ArrowDown')return;
        input.setAttribute('aria-expanded','true');
        input.setAttribute('aria-controls','countries');
        const menu=document.createElement('div');menu.id='countries';menu.role='listbox';
        const option=document.createElement('div');option.role='option';option.textContent='United States';
        option.onclick=()=>{
          document.querySelector('.select__single-value').textContent=option.textContent;
          input.setAttribute('aria-expanded','false');menu.remove();
        };
        menu.append(option);document.body.append(menu);
      });
      </script>`;
    const result = await run(browser, entry('react-select', html, 'greenhouse'), { country: 'United States' }, {
      mode: 'local', tokenizer, reserveLoad: load, ask: async () => assert.fail('Country should bind by rule'),
    });
    assert.equal(result.result?.proven, 1, JSON.stringify(result.steps));
    assert.equal(result.steps[0].recipe.family, 'Greenhouse');
    assert.equal(result.steps[0].recipe.opener, 'keyOpen');
    assert.equal(result.safety.verified, true);
  } finally { await browser.close(); }
});

test('proves a pending file selection after replacement and rejects a different file with the same name', async () => {
  const browser = await launch();
  try {
    const html = action => `<form><div class="field"><label for="resume">Resume</label>
      <input id="resume" type="file"><span></span></div></form>
      <script>document.querySelector('#resume').onchange = e => {
        const input = e.target;
        // Deliver the write attempt to the fence before the fixture changes its field.
        const upload = new XMLHttpRequest();
        upload.open('PUT', '/upload', false);
        try { upload.send(input.files[0]); } catch {}
        input.nextElementSibling.textContent = 'Uploading resume';
        queueMicrotask(() => {
          ${action}
          document.querySelector('span').textContent = 'Could not upload';
        });
      };</script>`;
    const contents = [
      ["input.replaceWith(input.cloneNode()); document.querySelector('#resume').replaceWith(document.createElement('div'))", true],
      ["const transfer = new DataTransfer(); transfer.items.add(new File(['bad'], input.files[0].name)); input.files = transfer.files", false],
    ];
    for (const [action, match] of contents) {
      const receipt = await run(browser, entry('file-lifecycle', html(action)), { resume: 'anorha-test.pdf' }, {
        mode: 'local', tokenizer, reserveLoad: load, ask: async () => assert.fail('Resume should bind by rule'),
      });
      assert.equal(receipt.steps[0].file.state, 'selected-not-sent', JSON.stringify(receipt.steps[0].file));
      assert.equal(receipt.fields[0].state, match ? 'selected-not-sent' : 'unproven');
      assert.equal(receipt.fields[0].match, match);
      assert.equal(receipt.safety.writesReleased, 0);
      assert.ok(receipt.safety.requests.some(row => row.method === 'PUT' && row.outcome === 'blocked'));
      assert.equal(receipt.safety.verified, true);
    }
  } finally { await browser.close(); }
});

test('waits for results from the search prefix, ignores a same-named city elsewhere, and proves the choice', async () => {
  const browser = await launch();
  try {
    const html = `<label for="city">Location (City)</label><div class="select__control">
       <input id="city" role="combobox" class="select__input" aria-controls="options" aria-expanded="false"><span class="select__single-value"></span>
       <div id="options" role="listbox"></div></div>
       <script>const city = document.querySelector('#city'); const options = document.querySelector('#options');
         city.onkeydown = () => city.setAttribute('aria-expanded', 'true');
         city.oninput = () => setTimeout(() => {
           if (city.value !== 'San Fran') return;
           for (const label of ['San Francisco, Cebu, Philippines', 'San Francisco, California, United States']) {
             const option = document.createElement('div'); option.role='option'; option.textContent=label;
             option.onclick=()=>{document.querySelector('span').textContent=label; options.replaceChildren();};
             options.append(option);
           }
         }, 70);
       </script>`;
    const receipt = await run(browser, entry('delayed-choice', html, 'greenhouse'),
      { city: 'San Francisco', location: 'San Francisco, California, United States' }, {
        mode: 'local', tokenizer, reserveLoad: load, ask: async () => assert.fail('City should bind by rule'),
      });
    assert.equal(receipt.result.proven, 1);
    assert.equal(receipt.steps[0].picker.arrival, 'after-typing-dom');
    assert.deepEqual(receipt.steps[0].picker.searches, ['San Fran']);
    assert.equal(receipt.fields[0].onPage, 'San Francisco, California, United States');
    assert.equal(receipt.safety.verified, true);
  } finally { await browser.close(); }
});
