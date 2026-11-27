import assert from 'node:assert/strict';
import { test } from 'node:test';
import { playwrightBrowser } from '../server/browser-adapter.mjs';
import { createEngine, describeUrl } from '../server/engine.mjs';
import { finalControl } from '../server/perform.mjs';
import { compatible } from '../src/bind.mjs';
import { readUrl } from '../src/navigation-guard.mjs';
import { matches, onNode } from '../src/prove.mjs';
import { readFiles } from '../extension/file-policy.js';

test('application entry admits only known public paths and rejects commands', () => {
  for (const url of [
    'https://apply.workable.com/example/j/A2303FD77E/apply/',
    'https://career.teamtailor.com/en/jobs/1234-example/applications/new',
    'https://example.jobs.personio.de/job/1234/apply?language=en',
    'https://example.pinpointhq.com/postings/1234-abcd/applications/new',
    'https://example.applytojob.com/apply/1234abcd/Sample-Job',
  ]) assert.ok(readUrl(url), url);
  for (const url of [
    'https://apply.workable.com/example/j/A2303FD77E/apply/?action=send',
    'https://apply.workable.com/example/apply/',
    'https://career.teamtailor.com/jobs/1234-example/applications/submit',
    'https://career.teamtailor.com/jobs/1234-example/applications/new?submit=true',
    'https://example.org/jobs/1234-example/applications/new',
    'https://example.applytojob.com/apply/1234abcd/submit',
  ]) assert.equal(readUrl(url), undefined, url);
});

test('keeps the calling code and meaning of the supplied answer in proof', () => {
  assert.ok(matches('phone', '4155550143', '+1 (415) 555-0143'));
  assert.equal(matches('phone', '4155550143', '+41 55 550 14 3'), false);
  const data = { years: '5', cover: 'Cover letter text', availability: 'Two weeks' };
  assert.equal(compatible({ kind: 'text', question: 'Available from * (required)' }, 'years', data), false);
  assert.equal(compatible({ kind: 'text', question: 'Do you have experience selling API products?' }, 'years', data), false);
  assert.equal(compatible({ kind: 'text', question: 'Why this employer?' }, 'cover', data), false);
  assert.equal(compatible({ kind: 'text', question: 'Available from * (required)' }, 'availability', data), true);
});

test('proof reads scoped source details, relocation, and a replaced upload from the form', async () => {
  const url = 'https://jobs.lever.co/palantir/4d5eb9e3-8f94-442d-9177-a9f036d8e932/apply';
  const page = `<!doctype html><title>Application</title>
    <form>
      <div tabindex="-1">Submit your application
        <label>Email <input type="email" name="email"></label>
      </div>
      <div role="tabpanel" tabindex="0" aria-label="Application">
        <label>Source <select name="source">
          <option value="">Select</option><option value="web">Palantir Website</option><option value="1">LinkedIn</option>
        </select></label>
        <div class="application-question custom-question">
          <h4>How did you hear about us?</h4>
          <label><input type="radio" name="employee-source" value="friend">Referral</label>
          <label><input type="radio" name="employee-source" value="other">Other</label>
        </div>
        <div class="application-question custom-question">
          <h4>If other, please specify:</h4><input name="details" placeholder="Type your response">
        </div>
        <div class="application-question custom-question">
          <h4>Would you be open to relocating to any of these locations?</h4>
          <label><input type="radio" name="relocation" value="local">I live in the Bay Area</label>
          <label><input type="radio" name="relocation" value="open">Open to relocating</label>
        </div>
        <button type="submit" disabled>Submit application</button>
      </div>
      <div id="attachments"><div class="application-file">
        <h4>Resume</h4><input id="document-1" name="attachment1" type="file" aria-label="Attach" accept=".pdf" />
      </div></div>
      <div><h4>Cover letter</h4><input name="attachment2" type="file" aria-label="Attach" accept=".pdf" /></div>
      <label for="experience">How many years of post college experience do you have?</label>
      <select id="experience" name="post-college"><option>Choose</option></select>
    </form>
    <script>
      const resume = document.getElementById('document-1');
      resume.addEventListener('change', () => {
        const file = resume.files[0];
        if (!file) return;
        const shown = document.createElement('span');
        shown.textContent = file.name;
        document.getElementById('attachments').replaceChildren(shown);
      });
    </script>`;
  const browser = await playwrightBrowser();
  try {
    const target = await browser.createNavigationTarget({ continuations: true });
    try {
      await target.startNavigation({ resolve: () => ({ html: page }) });
      const landing = await target.readNavigation(url);
      const engine = createEngine({});
      const session = await engine.prepare(describeUrl(url), target, 'test', landing);
      const fill = await engine.fill(session, {
        email: 'synthetic@example.com', resume: 'anorha-test.pdf', source: 'Company website', relocate: 'Yes',
      });
      const email = fill.proof.find(field => field.key === 'email');
      const [website, other] = fill.proof.filter(field => field.key === 'source');
      const relocate = fill.proof.find(field => field.key === 'relocate');
      const resume = fill.proof.find(field => field.key === 'resume');
      assert.ok(email.match);
      assert.equal(website.onPage, 'Palantir Website');
      assert.equal(website.match, true);
      assert.equal(other.match, true);
      assert.deepEqual(other.onPage, { option: 'Other', detail: 'Company website' });
      assert.equal(relocate.match, true);
      assert.equal(relocate.onPage, 'Open to relocating');
      const terminal = finalControl(session.controls, session.observed.nodes);
      assert.equal(terminal.label, 'Submit application');
      assert.equal(resume.match, true);
      assert.equal(resume.file.ui.kind, 'filename');
      assert.equal(resume.file.ui.text, 'anorha-test.pdf');
      const cover = session.observed.nodes.find(node => node.attrs.name === 'attachment2');
      assert.deepEqual(await onNode(cover, readFiles), []);
      const audit = await target.audit();
      assert.equal(audit.writesReleased, 0);
      assert.equal(audit.commitClicks, 0);
    } finally { await target.close(); }
  } finally { await browser.close(); }
});
