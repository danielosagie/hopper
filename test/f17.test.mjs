import assert from 'node:assert/strict';
import { test } from 'node:test';
import { playwrightBrowser } from '../server/browser-adapter.mjs';
import { createEngine, describeUrl } from '../server/engine.mjs';
import { answerValue, compatible } from '../src/bind.mjs';
import { scoreForm } from './score-f17.mjs';

test('checks the question and the supplied value before it allows a binding', () => {
  const data = {
    city: 'Seattle', availability: 'Two weeks', years: '5', authorized: 'Yes',
    sponsor: 'No', country: 'United States', resume: 'anorha-test.pdf',
    first: 'Taylor', linkedin: 'https://example.com/test', salary: '100000',
  };
  for (const [question, key, kind = 'text'] of [
    ['Available from * (required)', 'years'],
    ['How many years of sales experience do you have?', 'years'],
    ['Your address', 'city'],
    ['Preferred name (if different from your legal name)?', 'first'],
    ['What is your desired pay range?', 'salary'],
    ['Learn more about our mission.', 'linkedin'],
    ['Do you have unrestricted right to work in the United States?', 'authorized', 'dropdown'],
    ['Are you authorized to work in the country for which you applied?', 'authorized', 'dropdown'],
    ['Are you authorized to work in India?', 'authorized', 'dropdown'],
    ['Cover letter', 'resume', 'file'],
    ['.pdf,.docx', 'resume', 'file'],
  ]) assert.equal(compatible({ question, kind }, key, data), false, question);
  assert.ok(compatible({ question: 'Available from * (required)', kind: 'text' }, 'availability', data));
  assert.ok(compatible({ question: 'City', kind: 'text' }, 'city', data));
  assert.ok(compatible({ question: 'Would you like to include your LinkedIn profile, personal website or blog?', kind: 'text' },
    'linkedin', data));
  const residence = { question: 'Do you currently reside in the Netherlands?', kind: 'choice' };
  assert.ok(compatible(residence, 'country', data));
  assert.equal(answerValue(residence, 'country', data), 'No');
  assert.ok(compatible({ question: 'Are you currently eligible to work in your country of residence?', kind: 'dropdown' },
    'authorized', data));
  assert.equal(compatible({ question: 'Do you require sponsorship to work here?', kind: 'dropdown' }, 'sponsor', data), false);
  assert.equal(compatible({ question: 'Are you based in our London office, or willing to relocate?', kind: 'choice' },
    'country', data), false);
  assert.ok(compatible({ question: 'Résumé', kind: 'file' }, 'resume', data));
  assert.equal(compatible({ question: 'City', kind: 'text' }, 'city', { city: '12 Example Ave' }), false);
  assert.equal(compatible({ question: 'Years of work experience', kind: 'text' }, 'years', { years: 'Two weeks' }), false);
  assert.equal(compatible({ question: 'Available from', kind: 'text', node: { attrs: { type: 'date' } } },
    'availability', data), false);
});

test('reads the question beside an anonymous picker and uses guarded native input for its owned option', async () => {
  const question = 'Are you legally authorized to work in the United States?';
  const html = `<form>
    <div><p>${question}</p><div><div role="combobox" tabindex="0" aria-expanded="false"><span>Select</span></div></div></div>
    <label>How did you hear about us? <select name="source" required>
      <option value="" disabled selected>Please select</option>
      <option value="Company website">Referral</option><option value="linkedin">LinkedIn</option>
    </select></label>
    <label>Why do you want to work at this company? <textarea></textarea></label>
    <button type="submit">Submit application</button></form>
    <script>
      const picker = document.querySelector('[role=combobox]');
      picker.onkeydown = e => {
        if (!e.isTrusted || e.key !== 'ArrowDown') return;
        const menu = document.createElement('div');
        menu.role = 'listbox'; menu.id = 'answers';
        picker.setAttribute('aria-controls', menu.id);
        picker.setAttribute('aria-expanded', 'true');
        for (const text of ['Yes', 'No']) {
          const option = document.createElement('div');
          option.role = 'option'; option.textContent = text;
          option.onclick = event => {
            if (!event.isTrusted) return;
            picker.querySelector('span').textContent = text;
            picker.setAttribute('aria-expanded', 'false');
            menu.remove();
          };
          menu.append(option);
        }
        picker.after(menu);
      };
    </script>`;
  const browser = await playwrightBrowser();
  const target = await browser.createNavigationTarget({ continuations: true });
  try {
    const url = 'https://fixture.invalid/application';
    await target.startNavigation({ resolve: () => ({ html }) });
    const landing = await target.readNavigation(url);
    const engine = createEngine({});
    const session = await engine.prepare(describeUrl(url), target, 'test', landing);
    const result = await engine.fill(session, { country: 'United States', authorized: 'Yes',
      source: 'Company website', cover: 'Synthetic cover note' }, {
      model: (_input, schema) => ({ bindings: Object.fromEntries(schema.required.map(id => [id, 'cover'])) }),
    });
    assert.equal(result.error, undefined);
    assert.equal(result.proof.find(field => field.label === question)?.onPage, 'Yes');
    assert.equal(result.actions.find(action => action.key === 'authorized')?.picker.nativeClick, true);
    assert.deepEqual(result.needDetails.find(need => need.question.startsWith('How did'))?.options, ['Referral', 'LinkedIn']);
    assert.equal(result.proof.find(field => field.key === 'source')?.onPage, 'Please select');
    assert.equal(result.needDetails.find(need => need.question.startsWith('Why do'))?.reason, 'no supplied answer');
    assert.equal(result.actions.some(action => action.key === 'cover'), false);
    const safety = await target.audit();
    assert.equal(safety.submits, 0);
    assert.equal(safety.commitClicks, 0);
    assert.equal(safety.writesReleased, 0);
  } finally {
    await target.close();
    await browser.close();
  }
});

test('the answer key rejects matching read-back for the wrong question', () => {
  const run = {
    bindings: [{ id: 1, question: 'Available from' }, { id: 2, question: 'Resume' }],
    proof: [
      { id: 1, key: 'years', asked: '5', match: true, label: 'Available from', kind: 'text' },
      { id: 2, key: 'resume', asked: 'anorha-test.pdf', match: false, label: 'Resume', kind: 'file upload', level: 'held' },
    ],
    needDetails: [{ id: 2, question: 'Resume' }],
    actions: [{ id: 1, op: 'fill', verified: true }, { id: 2, op: 'upload', verified: false }],
  };
  const key = [
    { id: 1, answer: 'availability', question: 'Available from' },
    { id: 2, answer: 'resume', question: 'Resume' },
  ];
  const { score } = scoreForm(run, key, { availability: 'Two weeks', years: '5', resume: 'anorha-test.pdf' });
  assert.equal(score.raw, 1);
  assert.equal(score.reviewed, 0);
  assert.equal(score.wrong, 1);
  assert.equal(score.needs, 1);
  assert.equal(score.missingNeeds, 1);
});
