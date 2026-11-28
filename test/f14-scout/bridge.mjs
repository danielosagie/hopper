import { hopperEnv } from '../../src/env.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { bindingFields, compatible } from '../../src/bind.mjs';
import { proofInventory } from '../../src/browser.mjs';
import { onNode, prove } from '../../src/prove.mjs';
import { parents } from '../../src/observe.mjs';
import { armFile, finishFile } from '../../extension/file-policy.js';
import { bindingRequest } from '../../src/model.mjs';
import { createEngine } from '../../server/engine.mjs';
import { finalControl } from '../../server/perform.mjs';

const scratch = hopperEnv('HOPPER_F14_SCOUT_SCRATCH');
const content = await readFile(resolve(scratch, 'f14-content.js'), 'utf8');
const runtime = pathToFileURL(resolve(scratch, 'f14-worker.mjs'));
const world = 'F14 Scout content';
const tabId = 14;
const id = 'f14-synthetic';
const listeners = { addListener() {} };
const bytes = await readFile('fixtures/anorha-test.pdf');
const normalize = text => text.toLowerCase().replace(/[*✱∗]/g, '').replace(/\s+/g, ' ').trim();
const keyMap = {
  firstName: 'first', lastName: 'last', fullName: 'full', phoneCountry: 'country',
  email: 'email', phone: 'phone', city: 'city', state: 'state', postalCode: 'postal', country: 'country',
  location: 'location', linkedin: 'linkedin', github: 'github', website: 'website', portfolio: 'website',
  currentEmployer: 'company', authorizedUS: 'authorized', needsSponsorship: 'sponsor',
  heardAbout: 'source', salaryExpectation: 'salary', earliestStart: 'availability', noticePeriod: 'availability',
  yearsExperience: 'years', resume: 'resume', 'standing:willingToRelocate': 'relocate',
};
const mappedKeys = Object.fromEntries(Object.entries(keyMap).filter(([key]) =>
  !['phoneCountry', 'portfolio', 'noticePeriod', 'standing:willingToRelocate'].includes(key)));
const engine = createEngine({});
// The extension's worker uses Web Locks for serialized settings and inputs.
// The benchmark dispatches one top-level worker request at a time.
Object.defineProperty(navigator, 'locks', { value: {
  async request(_name, work) { return work(); },
} });
const memory = () => {
  const state = {};
  return {
    async get(key) { return { [key]: structuredClone(state[key]) }; },
    async set(update) { Object.assign(state, structuredClone(update)); },
  };
};

function scoutProfile(profile) {
  const { first, last, full, email, phone, city, state, postal, country, linkedin, github, website,
    company, authorized, sponsor, source, relocate, salary, availability, years, resume } = profile;
  return {
    seekerName: full, jobs: [], answerBank: null,
    standingAnswers: { 'standing:willingToRelocate': relocate.toLowerCase(), 'standing:heardAbout': 'company_site' },
    resume: { url: 'about:blank', fileName: resume, bytes: bytes.length },
    profile: {
      firstName: first, lastName: last, email, phone, city, state, phoneCountry: country,
      address: { city, state, postalCode: postal, country }, links: { linkedin, github, website },
      currentEmployer: company, workAuth: { authorizedUS: authorized.toLowerCase(), needsSponsorship: sponsor.toLowerCase() },
      heardAbout: source, salaryExpectation: salary, earliestStart: availability, yearsExperience: Number(years),
      education: [], experience: [], updatedAt: 0,
    },
  };
}

// The service is absent. This local replacement maps Scout's own snapshot to
// Scout profile keys using the same pinned model and value-free prompt as fc.
async function mapPlan(snapshot, profile, ask) {
  const choices = ['combobox', 'radio', 'select', 'checkbox'];
  const data = Object.fromEntries(Object.entries(mappedKeys).map(([key, value]) => [key, profile[value]]));
  const fields = snapshot.fields.map(field => ({
    ...field, kind: field.kind === 'file' ? 'file' : choices.includes(field.kind) ? 'choice' : 'text',
    question: field.label, choices: [], options: field.options ?? [], required: field.required === 'yes',
  }));
  const request = bindingRequest(fields, data, (field, key) =>
    field.choice ? field.choice.key === key : field.kind === 'file' ? key === 'resume' :
      key !== 'resume' && (field.kind !== 'choice' || !['firstName', 'lastName', 'fullName', 'email', 'phone',
        'website', 'linkedin', 'github', 'yearsExperience'].includes(key)));
  const { bindings } = await ask(request.input, request.schema);
  return { source: 'model', confidence: 1, steps: fields.flatMap(field => {
    if (field.kind === 'file' && /résumé|resume|\bcv\b|curriculum vitae/i.test([field.label, field.name].join(' ')) &&
        !/autofill|cover[- ]?letter/i.test(field.label)) {
      return [{ id: field.id, key: 'resume', action: 'upload' }];
    }
    const key = bindings[field.id];
    if (!key || !Object.hasOwn(data, key)) return [];
    if (key === 'resume') return [{ id: field.id, key, action: 'upload' }];
    if (field.kind === 'choice') return [{ id: field.id, key, action: 'choose', optionText: String(data[key]) }];
    return [{ id: field.id, key, action: 'set', value: String(data[key]) }];
  }) };
}

async function evaluate(root, expression, contextId) {
  const { result, exceptionDetails } = await root.send('Runtime.evaluate', {
    expression, contextId, awaitPromise: true, returnByValue: true,
  });
  if (exceptionDetails) throw Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
  return result.value;
}

const commands = new Set([
  'Page.enable', 'Runtime.enable', 'DOM.enable', 'Target.setAutoAttach', 'DOM.getDocument', 'DOM.performSearch',
  'DOM.getSearchResults', 'DOM.resolveNode', 'DOM.discardSearchResults', 'DOM.getBoxModel', 'DOM.focus',
  'DOM.setFileInputFiles', 'Runtime.callFunctionOn', 'Runtime.releaseObject', 'Emulation.setFocusEmulationEnabled',
  'Input.dispatchKeyEvent', 'Input.dispatchMouseEvent', 'Input.insertText',
]);
const descriptor = field => normalize(field.label) + '\x00' + field.kind;

export async function compare({ target, transport: { page, root }, entry, profile, baseline, elapsed, ask }) {
  const landing = await target.readNavigation(entry.url);
  const session = await engine.prepare(entry, target, id, landing);
  if (session.gate || session.error) {
    return { gate: session.gate, error: session.error, wall: elapsed(), proof: [], filled: 0, modelCalls: 0 };
  }
  const initial = bindingFields(entry, session.controls, session.observed.nodes, profile);
  const shared = (baseline.proof ?? []).filter(row => row.key && row.asked !== undefined);
  const aliases = new Map(shared.map(row => [descriptor(row), row]));
  function inventory(current, extra = []) {
    const bindings = new Map();
    for (const field of current.fields) {
      const candidates = shared.filter(row => normalize(row.label) === normalize(field.question));
      const match = candidates.find(row => row.id === field.id) ?? (candidates.length === 1 && candidates[0]);
      const own = extra.find(item => item.key && field.choices.some(c =>
        c.node.attrs['data-scout-id'] === item.id || c.backing?.attrs['data-scout-id'] === item.id));
      const key = [own?.key, match?.key, field.rule].find(key =>
        typeof key === 'string' && key !== 'skip' && compatible(field, key, profile));
      if (key) bindings.set(field.key, { binding: key });
    }
    return proofInventory(current.fields, current.expected, bindings).filter(field => field.key);
  }
  const fileProbes = await Promise.all(inventory(initial).filter(row => row.kind === 'file upload').map(async field => {
    const node = field.nodes[0];
    const root = [...parents(node)].find(parent => parent.tag === 'html');
    const token = await onNode(node, armFile, [profile.resume, bytes.length]);
    return { field, root, token };
  }));
  const { frameTree } = await root.send('Page.getFrameTree');
  const { executionContextId } = await root.send('Page.createIsolatedWorld', { frameId: frameTree.frame.id, worldName: world });
  const isolated = expression => evaluate(root, expression, executionContextId);
  await root.send('Runtime.addBinding', { name: '__f14Send', executionContextId });
  await isolated(content);
  const stash = { local: memory(), session: memory() };
  const read = message => isolated('__f14Read(' + JSON.stringify(message) + ')');
  const fixture = resolve('fixtures', profile.resume);
  globalThis.chrome = {
    runtime: { id },
    storage: stash,
    tabs: { sendMessage: async (_tab, message) => read(message), get: async () => ({ id: tabId, url: page.url() }) },
    scripting: { executeScript: async ({ func, args }) => {
      if (args[1].kind === 'file') {
        assert.equal(args[1].file.fileName, profile.resume);
        assert.equal(args[1].file.base64, bytes.toString('base64'));
      }
      const value = await evaluate(root, '(' + func + ')(...' + JSON.stringify(args) + ')');
      return [{ result: value }];
    } },
    debugger: {
      onEvent: listeners, onDetach: listeners, async getTargets() { return []; }, async attach() {}, async detach() {},
      sendCommand({ sessionId }, method, params) {
        assert.ok(!sessionId && commands.has(method), method);
        if (method === 'DOM.setFileInputFiles') assert.deepEqual(params.files, [fixture]);
        return root.send(method, params);
      },
    },
    downloads: {
      async download({ url }) { assert.equal(url, 'data:application/pdf;base64,' + bytes.toString('base64')); return 1; },
      async search() { return [{ state: 'complete', filename: fixture }]; },
      async cancel() {}, async removeFile() {}, async erase() {},
    },
  };
  const worker = await import(runtime.href);
  const context = { job: null, questionStatus: 'ready', questions: ['Cover letter', 'Additional information', 'Additional comments']
    .map((prompt, index) => ({ key: 'synthetic-' + index, prompt, kind: 'textarea', required: false,
      answer: profile.cover, answerOrigin: 'written', needsInput: false })) };
  const stubCalls = {};
  let modelCalls = 0;
  const optionScopes = [];
  const sender = { id, url: landing.url, frameId: 0, documentId: frameTree.frame.id, tab: { id: tabId, url: landing.url } };
  function count(name) { stubCalls[name] = (stubCalls[name] ?? 0) + 1; }
  async function handle(message) {
    switch (message.type) {
      case 'scout.cdp':
      case 'scout.primitive': {
        assert.match(message.token, /^[a-f0-9-]{36}$/);
        const command = (await read({ type: 'scout.cdp.read', token: message.token, consume: false }))?.value;
        const value = command?.value ?? command?.command?.value ?? command?.command?.query;
        target.recordValue(value ?? '');
        if (value && profile.city.toLowerCase().startsWith(String(value).toLowerCase().trim())) {
          const locationInput = await isolated(`Boolean(document.querySelector('[data-scout-cdp="${message.token}"]')
            ?.matches('#location-input,.select__input[aria-label*="city" i], #candidate-location'))`);
          if (locationInput) {
            const clear = target.recordOptionQuery(value);
            if (clear) optionScopes.push(clear);
          }
        }
        return (message.type === 'scout.cdp' ? worker.executeCdpInput : worker.executeMainInput)(message, {
          ...sender, tab: { id: tabId, url: page.url() },
        });
      }
      case 'scout.page':
        count(message.type);
        return { connection: 'connected', data: scoutProfile(profile), context, demographics: 'no' };
      case 'scout.selectJob':
        count(message.type);
        return { context };
      case 'scout.recipe':
        count(message.type);
        return worker.cachedRecipe({ recipeFor: async () => null }, {
          ...message.detection, fieldLabels: message.snapshot.fields.map(field => field.label), tenant: entry.company,
        });
      case 'scout.plan':
        count(message.type);
        if (modelCalls >= 3) throw Error('Local benchmark model budget reached');
        modelCalls++;
        return mapPlan(message.snapshot, profile, ask);
      case 'scout.resume':
        count(message.type);
        assert.equal(message.kind, undefined);
        return { base64: bytes.toString('base64'), fileName: profile.resume, mime: 'application/pdf' };
      case 'scout.questions':
        count(message.type);
        return { status: 'no_job', reason: 'Synthetic benchmark' };
      case 'scout.report':
        count(message.type);
        return { applicationId: null };
      default:
        throw Error('Unexpected Scout message ' + message.type);
    }
  }
  function dispatch(event) {
    if (event.name !== '__f14Send' || event.executionContextId !== executionContextId) return;
    const { id, message } = JSON.parse(event.payload);
    const reply = result => isolated('__f14Reply(' + JSON.stringify(id) + ',' + JSON.stringify(result) + ')');
    handle(message).then(value => reply({ ok: true, value }), error => reply({ ok: false, reason: String(error) })).catch(() => {});
  }
  root.on('Runtime.bindingCalled', dispatch);
  let result;
  let error;
  try { result = await isolated('__f14Fill()'); }
  catch (cause) { error = String(cause); }
  finally {
    root.off('Runtime.bindingCalled', dispatch);
    for (const clear of optionScopes) clear();
  }
  const wall = elapsed();
  const updated = await engine.observe(session);
  const current = bindingFields(entry, updated.controls, updated.nodes, profile);
  const extra = (result?.results ?? []).filter(row => ['filled', 'chose', 'uploaded'].includes(row.outcome))
    .map(row => ({ ...row, key: keyMap[row.key] }));
  const files = new Map(await Promise.all(fileProbes.map(async ({ field, root, token }) =>
    [field.id, await onNode(root, finishFile, [token]).catch(() => undefined)])));
  const fields = inventory(current, extra);
  for (const field of inventory(initial)) {
    if (!fields.some(item => item.id === field.id) && !fields.some(item => descriptor(item) === descriptor(field))) {
      fields.push({ ...field, nodes: [] });
    }
  }
  const proof = await prove(entry, fields.map(field => ({ ...field, file: files.get(field.id) })), profile);
  const stop = finalControl(updated.controls, updated.nodes);
  return { stop: stop && { label: stop.label }, wall, modelCalls, error, stubCalls, result, proof,
    unmatchedBenchmarkFields: [...aliases.keys()].filter(key => !proof.some(row => descriptor(row) === key)) };
}
