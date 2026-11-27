import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fakeOptions, fakeProfile } from '../integrations/scout/fixture.mjs';
import { fromScoutProfile, toScoutQuestions } from '../integrations/scout/index.mjs';
import { emitTray } from '../integrations/tray/emit.mjs';
import { createClient } from '../sdk/index.mjs';
import { startServer } from '../server/index.mjs';

test('the URL emitter compiles a listing and never fills or publishes it', async () => {
  const requests = [];
  const server = createServer((request, response) => {
    requests.push([request.method, request.url]);
    if (request.url === '/robots.txt') return response.end('User-agent: *\nAllow: /\n');
    response.setHeader('Content-Type', 'text/html');
    response.end(`<form action="/publish" method="post">
      <label>Title <input name="title"></label>
      <label>Price <input name="price"></label>
      <label>Description <textarea name="description"></textarea></label>
      <label>Condition <select name="condition"><option>Used</option></select></label>
      <button>Publish</button>
    </form>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const directory = await mkdtemp(join(tmpdir(), 'fc-tray-test-'));
  try {
    const url = 'http://127.0.0.1:' + server.address().port + '/listing';
    const data = { title: 'Fake title', price: 12, description: 'Fake listing', condition: 'Used' };
    await assert.rejects(emitTray(url, { ...data, title: true }, directory), /Invalid listing value for title/);
    const result = await emitTray(url, data, directory);
    assert.deepEqual(result.fields, ['title', 'price', 'description', 'condition']);
    const definition = JSON.parse(await readFile(join(directory, 'post.json'), 'utf8'));
    const source = await readFile(join(directory, 'post.ts'), 'utf8');
    assert.equal(definition.entryUrl, url);
    assert.deepEqual(definition.commitControl, { role: 'button', name: 'Publish' });
    assert.deepEqual(definition.continuations, []);
    assert.equal(definition.fields.find(field => field.field === 'condition').readBack.read, 'selected-text');
    assert.match(source, /selectOption\(item.condition\)/);
    assert.doesNotMatch(source + JSON.stringify(definition), /Fake title|Fake listing/);
    assert.deepEqual(requests, [['GET', '/robots.txt'], ['GET', '/listing']]);
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  }
});

test('Scout profile maps to scalar dry-run data and defers absent or scoped facts', () => {
  const mapped = fromScoutProfile(fakeProfile, fakeOptions);
  assert.deepEqual(mapped, {
    first: 'Taylor', last: 'Fixture', full: 'Taylor Fixture', email: 'form-compiler@example.com',
    phone: '4155550143', city: 'San Francisco', state: 'California', country: 'United States', postal: '94103',
    location: 'San Francisco, California, United States',
    linkedin: 'https://www.linkedin.com/in/form-compiler-example',
    github: 'https://github.com/form-compiler-example', website: 'https://example.com',
    company: 'Example Test Company', salary: '100000', availability: 'Two weeks', years: 5,
    relocate: 'Yes', source: 'Company website', consent: true, resume: 'anorha-test.pdf',
  });
  assert.equal(fromScoutProfile(fakeProfile, { workCountry: 'US' }).authorized, 'Yes');
  assert.equal(fromScoutProfile(fakeProfile, { workCountry: 'US' }).sponsor, 'No');
  const deferred = fromScoutProfile({
    ...fakeProfile, workAuth: { authorizedUS: 'yes', needsSponsorship: 'future' },
    askEachTime: ['firstName', 'address.city', 'workAuth.authorizedUS'],
  }, { workCountry: 'US', standingAnswers: { 'standing:heardAbout': 'ask_each_time', 'standing:privacyConsent': 'no' } });
  for (const key of ['authorized', 'city', 'first', 'full', 'location', 'source', 'sponsor']) {
    assert.equal(Object.hasOwn(deferred, key), false, key);
  }
  assert.equal(deferred.consent, false);
  assert.throws(() => fromScoutProfile(fakeProfile, { resumeFixture: '/tmp/resume.pdf' }), /synthetic/);
});

test('Scout receives fc needs as required extension questions', () => {
  assert.deepEqual(toScoutQuestions([
    { step: 1, field: ' What makes this role   interesting? ' }, 'What makes this role interesting?',
    '', { step: 'details', field: 'Where do you want to work?' },
  ]), [
    { prompt: 'What makes this role interesting?', required: 'yes' },
    { prompt: 'Where do you want to work?', required: 'yes' },
  ]);
});

test('the Scout cover letter reaches the dry goal and the unanswered prompt returns to Scout', async () => {
  const html = `<h1>Application</h1><form>
    <label>Cover letter <textarea required name="cover_letter"></textarea></label>
    <label>What makes this role interesting? <textarea required name="motivation"></textarea></label>
    <button type="submit">Submit application</button>
  </form>`;
  const directory = await mkdtemp(join(tmpdir(), 'fc-scout-test-'));
  let server;
  try {
    server = await startServer({ directory, port: 0, model: false, migrate: false, resolveEntry: () => ({ html }) });
    const client = createClient({ baseUrl: server.url, token: (await readFile(server.tokenPath, 'utf8')).trim() });
    const coverLetter = 'This is a synthetic cover letter.';
    const data = fromScoutProfile({ ...fakeProfile, coverLetter });
    const receipt = await client.do('https://employer.invalid/form', 'Fill this form and stop before submit.', data);
    assert.ok(receipt.proof.some(field => field.key === 'cover' && field.onPage === coverLetter && field.match));
    assert.deepEqual(toScoutQuestions(receipt.needs), [{ prompt: 'What makes this role interesting?', required: 'yes' }]);
    assert.equal(receipt.stop.label, 'Submit application');
    assert.equal(receipt.safety.verified, true);
    assert.equal(receipt.safety.writesReleased, 0);
    assert.equal(receipt.safety.commitClicks, 0);
  } finally {
    await server?.close();
    await rm(directory, { recursive: true, force: true });
  }
});
