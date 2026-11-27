import { randomUUID } from 'node:crypto';
import { benchmarkTarget } from '../server/browser-adapter.mjs';
export { launch } from '../server/browser-adapter.mjs';
import { Actor } from './act.mjs';
import { parents, textOf } from './observe.mjs';
import { infer } from './infer.mjs';
import { diff, emit } from './emit.mjs';
import { formHash, locator, resolve, sections } from './locators.mjs';
import { coverage, prove } from './prove.mjs';
import { clock, measured, swapReady } from './timing.mjs';
import { fieldShape, same, sectionPlan, verificationJob } from './plan-state.mjs';
import { bindingRequest } from './model.mjs';
import { answerValue, bindingFields, compatible, validateBinding } from './bind.mjs';

function gate(info, status, fields) {
  const text = info.title + ' ' + info.sample;
  const controls = fields.filter(field => field.visible);
  const account = info.password || /sign in to (?:apply|continue)|already have an account|candidate home|create an account to apply/i.test(text);
  if (account && !controls.some(c => c.kind === 'file' || /first name|last name|cover letter|phone/i.test(c.question))) {
    return 'account gate';
  }
  if (controls.length) return null;
  if (info.challenge || /verify (?:that )?you are human|checking your browser|just a moment|attention required.*cloudflare/i.test(text)) return 'human verification gate';
  return status?.code >= 400 ? 'HTTP ' + status.code : 'form unavailable';
}

function selectBindings(groups, whole, data, cache) {
  const bindings = new Map();
  const hits = [];
  for (const [index, group] of groups.entries()) {
    const stored = whole?.sections[index] ?? cache.sections.get(group.hash);
    const restored = stored?.bindings.map((binding, i) => validateBinding(group.fields[i], binding, data));
    const hit = restored?.length === group.fields.length && restored.every(Boolean);
    if (hit) hits.push({ name: group.name, hash: group.hash, source: stored.source, company: stored.company, fields: restored.length });
    for (const [i, field] of group.fields.entries()) {
      const binding = (hit ? restored[i] : undefined) ?? field.rule;
      if (binding) bindings.set(field.key, { binding, source: hit ? 'cache' : 'rule' });
    }
  }
  return { bindings, hits };
}

const expectedKey = (field, data) => {
  if (field.rule === 'skip' || field.rule?.['needs-answer']) return;
  const key = field.reference?.key;
  return key && compatible(field, key, data) ? key : undefined;
};

export function proofInventory(fields, expected, bindings, data = {}) {
  const covered = new Set(fields.map(field => field.reference).filter(Boolean));
  return fields.flatMap(field => {
    const bound = bindings.get(field.key)?.binding;
    const key = typeof bound === 'string' && bound !== 'skip' ? bound : undefined;
    const node = field.backing ?? field.node;
    const kind = key === 'date' || node.attrs.type === 'date' ? 'date picker' :
      { file: 'file upload', dropdown: node.tag === 'select' && !field.backing ? 'native dropdown' : 'custom dropdown',
        choice: 'radio group', toggle: 'toggle', text: 'contenteditable' in node.attrs ? 'rich text' : 'text' }[field.kind];
    return [{ id: field.id, key, asked: key && answerValue(field, key, data), label: field.question, required: field.required, kind,
      nodes: field.choices.map(control => control.backing ?? control.node), group: field.kind === 'choice',
      choiceLabels: field.choices.map(control => control.label), options: field.options,
      sourceDetail: key === 'source' ? field.sourceDetail : undefined }];
  }).concat(expected.filter(field => !covered.has(field) && field.nodes.length === 0));
}

export function emptyCache() {
  return { forms: new Map(), sections: new Map() };
}

export function remember(cache, plan) {
  if (!plan) return;
  for (const section of plan.sections) {
    if (section.bindings?.every(Boolean) && !cache.sections.has(section.hash)) cache.sections.set(section.hash, section);
  }
  if (plan.sections.every(section => section.bindings?.every(Boolean))) cache.forms.set(plan.hash, plan);
}

function changedFields(old, group) {
  const before = old.fields;
  const after = group?.fields.map(fieldShape) ?? [];
  return Array.from({ length: Math.max(before.length, after.length) }, (_, index) => {
    const prior = before[index];
    const live = after[index];
    if (!prior || !live) return { field: (prior ?? live).question, reason: prior ? 'Field removed' : 'Field added' };
    if (prior.question !== live.question) return { field: live.question, reason: 'Label changed', before: prior.question, after: live.question };
    if (prior.accept !== live.accept) return { field: live.question, reason: 'File types changed', before: prior.accept, after: live.accept };
    if (prior.type !== live.type || prior.locator.kind !== live.locator.kind || prior.locator.tag !== live.locator.tag) {
      return { field: live.question, reason: 'Control type changed', before: prior.locator.tag, after: live.locator.tag };
    }
    if (prior.required !== live.required) return { field: live.question, reason: 'Requirement changed' };
    if (!same(prior.options, live.options) || !same(prior.choices, live.choices)) return { field: live.question, reason: 'Options changed' };
    if (!same(prior.locator, live.locator)) return { field: live.question, reason: 'Locator changed' };
  }).filter(Boolean);
}

function sectionDrift(old, group) {
  if (old.status === 'broken') return old.failure.failed;
  const changes = changedFields(old, group);
  if (changes.length) return changes[0];
}

// Run the binder and proof against a compiled session without owning its browser lifecycle.
export async function fillCompiled({ entry, data, initial, controls, actor, refresh, receipt,
  cache, mode, ask, onBindings, onStep, managed, previous, onRepair, explicitAnswer, questionDetails, inspectOptions, observeAnswerOptions }) {
  let current = initial;
  let currentByKey = new Map(initial.fields.map(field => [field.key, field]));
  const attempted = new Set();
  const replacements = new Map();
  const update = async () => {
    const snapshot = await refresh();
    controls = snapshot.controls;
    let live = bindingFields(entry, controls, snapshot.nodes, data, explicitAnswer);
    if (observeAnswerOptions) {
      await observeAnswerOptions(live.fields, actor);
      live = bindingFields(entry, controls, snapshot.nodes, data, explicitAnswer);
    }
    const byKey = new Map(live.fields.map(field => [field.key, field]));
    const added = live.fields.filter(field => !currentByKey.has(field.key));
    if (added.length) {
      for (const field of current.fields) {
        if (byKey.has(field.key) || !bindings.has(field.key)) continue;
        const replacement = resolve(locator(field), added.filter(candidate => candidate.question === field.question));
        const selected = bindings.get(field.key);
        if (!replacement || bindings.has(replacement.key) || !validateBinding(replacement, selected.binding, data)) continue;
        replacements.set(field.key, replacement.key);
        bindings.set(replacement.key, selected);
        if (attempted.has(field.key)) attempted.add(replacement.key);
      }
    }
    current = live;
    currentByKey = byKey;
  };
  function liveField(field) {
    let key = field.key;
    while (replacements.has(key)) key = replacements.get(key);
    return currentByKey.get(key);
  }
  const processing = clock();
  const groups = sections(entry.family, initial.fields, data);
  const hash = formHash(entry.family, groups);
  const whole = cache.forms.get(hash);
  const { bindings, hits } = selectBindings(groups, whole, data, cache);
  receipt.cache = { whole: Boolean(whole), hash, sections: hits, candidates: groups.length,
    crossCompany: hits.some(hit => hit.company && hit.company !== entry.company) };
  const repairQueue = new Map();
  const named = new Map(groups.map(group => [group.name, group]));
  if (previous) {
    for (const old of previous.sections) {
      const group = named.get(old.name);
      const failed = sectionDrift(old, group);
      for (const [index, field] of (group?.fields ?? []).entries()) {
        bindings.delete(field.key);
        if (failed) continue;
        const cached = old.fields[index];
        const binding = validateBinding(field, cached.answer, data);
        if (binding) bindings.set(field.key, { binding, source: 'cache', state: cached.state, since: cached.since });
        else if (field.rule) bindings.set(field.key, { binding: field.rule, source: 'rule' });
      }
      if (failed) repairQueue.set(old.name, { old, failed });
      else if (!hits.some(hit => hit.name === group.name)) {
        hits.push({ name: group.name, hash: group.hash, source: entry.id, company: entry.company, fields: group.fields.length });
      }
    }
    for (const group of groups) {
      if (previous.sections.some(part => part.name === group.name)) continue;
      const old = { name: group.name, fields: [], status: 'ready' };
      repairQueue.set(group.name, { old, failed: sectionDrift(old, group) });
    }
    receipt.cache.sections = hits.filter(hit => !repairQueue.has(hit.name));
    receipt.cache.whole = groups.every(group => previous.sections.some(part => part.name === group.name)) && !repairQueue.size;
  }
  if (managed) {
    for (const field of initial.fields) {
      const selected = bindings.get(field.key);
      if (selected?.source === 'cache' && !selected.state && same(field.rule, selected.binding)) selected.state = 'verified';
    }
  }
  async function bind(fields, section) {
    const unresolved = fields.filter(field => !bindings.has(field.key));
    if (!unresolved.length || mode === 'cache' || !ask) return;
    const request = bindingRequest(unresolved, data, compatible, { cloud: !section });
    if (!section) receipt.bindingRequest = request;
    await swapReady();
    const response = await measured(async () => {
      const result = await ask(request.input, request.schema, request);
      if (!result?.bindings || typeof result.bindings !== 'object') throw Error('Model returned no binding map');
      return result;
    });
    const rejections = [];
    if (!response.error) {
      for (const field of unresolved) {
        const supplied = response.value.bindings[field.id];
        const binding = validateBinding(field, supplied, data);
        if (binding) bindings.set(field.key, { binding, source: 'model' });
        else {
          rejections.push({ id: field.id, supplied });
          bindings.set(field.key, { binding: { 'needs-answer': field.question }, source: 'model' });
        }
      }
      for (const id of Object.keys(response.value.bindings)) {
        if (!unresolved.some(field => String(field.id) === id)) rejections.push({ id, reason: 'unknown field' });
      }
    }
    receipt.rounds.push({ timing: response.timing, ...response.value, section, error: response.error, rejections });
  }
  const held = new Set(groups.filter(group => repairQueue.has(group.name)).flatMap(group => group.fields.map(field => field.key)));
  await bind(initial.fields.filter(field => !held.has(field.key)));
  receipt.bindings = initial.fields.map(field => ({ id: field.id, question: field.question, required: field.required,
    expectedKey: expectedKey(field, data), ...bindings.get(field.key),
    state: bindings.has(field.key) ? bindings.get(field.key).state ??
      (bindings.get(field.key).source === 'rule' ? 'verified' : 'fast') : undefined }));
  if (onBindings) await onBindings(processing());
  const actionClock = clock();
  async function execute(field, key) {
    const before = controls;
    const value = answerValue(field, key, data);
    const action = await measured(() => actor.execute(field, key, value, controls));
    if (key === 'source' && action.value?.verified && action.value.onPage?.detail !== undefined) {
      const detail = current.fields.find(candidate => candidate.node.backend === field.sourceDetail?.backend &&
        candidate.node.frame === field.sourceDetail.frame);
      if (detail) bindings.set(detail.key, { binding: 'source', source: 'rule' });
    }
    if (onStep) await update();
    const step = { id: field.id, key, ...action.value, error: action.error, timing: action.timing,
      picker: actor.pickers.get(field.id), diff: controls === before ? '' : diff(before, controls) };
    receipt.steps.push(step);
    if (onStep) await onStep(step, controls, field, value);
  }

  for (let iteration = 0; iteration < 3; iteration++) {
    const withheld = repairQueue.size ? new Set(sections(entry.family, current.fields, data)
      .filter(group => repairQueue.has(group.name)).flatMap(group => group.fields.map(field => field.key))) : held;
    const pending = current.fields.filter(field => !attempted.has(field.key) && !withheld.has(field.key)).flatMap(field => {
      let binding = bindings.get(field.key);
      if (iteration && typeof field.rule === 'string' &&
          (typeof binding?.binding !== 'string' || binding.binding === 'skip')) {
        binding = { binding: field.rule, source: 'rule' };
      }
      if (!binding || typeof binding.binding !== 'string' || binding.binding === 'skip') return [];
      bindings.set(field.key, binding);
      return [[field, binding.binding]];
    });
    if (!pending.length && iteration) break;
    for (const [previousField, key] of pending) {
      const field = liveField(previousField);
      if (!field || attempted.has(field.key) || validateBinding(field, key, data) !== key) continue;
      attempted.add(field.key);
      await execute(field, key);
    }
    if (!onStep || !pending.length) await update();
  }

  const readProof = () => measured(() => {
    const inventory = proofInventory(current.fields, current.expected, bindings, data);
    const finalIds = new Set(inventory.map(field => field.id));
    const replacedIds = new Set(initial.fields.filter(field => replacements.has(field.key) && liveField(field)).map(field => field.id));
    const missing = proofInventory(initial.fields, initial.expected, bindings, data)
      .filter(field => field.id != null && !finalIds.has(field.id) && !replacedIds.has(field.id)).map(field => ({ ...field, nodes: [] }));
    const files = new Map(receipt.steps.map(step => [step.id, step.file]));
    return prove(entry, [...inventory, ...missing].map(field => ({ ...field, file: files.get(field.id) })), data);
  });
  let proof = await readProof();
  if (proof.error) throw Error(proof.error);
  if (managed) {
    for (const group of groups) {
      if (repairQueue.has(group.name)) continue;
      const old = previous?.sections.find(part => part.name === group.name) ??
        (hits.some(hit => hit.name === group.name) && sectionPlan(group, bindings, new Date().toISOString()));
      if (!old) continue;
      for (const field of group.fields) {
        if (bindings.get(field.key)?.source !== 'cache') continue;
        const step = receipt.steps.find(action => action.id === field.id && action.error);
        const row = proof.value.find(row => row.id === field.id && row.asked !== undefined && !row.match);
        if (!step && !row) continue;
        repairQueue.set(group.name, { old, failed: { field: field.question, reason: step?.error ?? row.reason,
          step: receipt.steps.find(action => action.id === field.id), proof: row } });
        break;
      }
    }
  }

  const repairs = [];
  const rebuilt = new Map();
  const repairedGroups = new Map();
  const at = new Date().toISOString();
  for (const [name, { old, failed }] of repairQueue) {
    const start = clock();
    const calls = receipt.rounds.length;
    const actionStart = receipt.steps.length;
    let group;
    let error;
    let repairedProof;
    try {
      await update();
      group = sections(entry.family, current.fields, data).find(part => part.name === name);
      if (!group) throw Error('Section locator did not match any live fields');
      const repairedFields = new Map();
      let live = group;
      for (let round = 0; round < 3 && live; round++) {
        const pending = live.fields.filter(field => !repairedFields.has(field.key));
        if (!pending.length) break;
        for (const field of pending) {
          bindings.delete(field.key);
          if (field.rule) bindings.set(field.key, { binding: field.rule, source: 'rule' });
        }
        await bind(pending, name);
        for (const field of pending) {
          repairedFields.set(field.key, field);
          const key = bindings.get(field.key)?.binding;
          if (typeof key === 'string' && key !== 'skip' && validateBinding(field, key, data) === key) await execute(field, key);
        }
        await update();
        live = sections(entry.family, current.fields, data).find(part => part.name === name);
      }
      proof = await readProof();
      if (proof.error) throw Error(proof.error);
      repairedProof = proof.value.filter(row => [...repairedFields.values()].some(field => field.id === row.id));
      const unproved = [...repairedFields.values()].find(field => {
        const key = bindings.get(field.key)?.binding;
        return typeof key === 'string' && key !== 'skip' && !repairedProof.some(row => row.id === field.id && row.match);
      });
      const failedAttempt = receipt.steps.slice(actionStart).find(step => step.error);
      if (failedAttempt) throw Error(failedAttempt.error);
      if (unproved) throw Error(repairedProof.find(row => row.id === unproved.id)?.reason ?? 'No proof for ' + unproved.question);
    } catch (failure) {
      error = String(failure);
    }
    const changes = changedFields(old, group);
    if (!changes.length) changes.push({ field: failed.field, reason: 'Section rebound and replayed' });
    const record = { section: name, status: error ? 'broken' : 'repaired', failed, error, proof: repairedProof,
      modelCalls: receipt.rounds.length - calls, timing: start(), before: old.hash, after: group?.hash,
      attempts: receipt.steps.slice(actionStart), changes };
    if (group) repairedGroups.set(name, group);
    rebuilt.set(name, error ? { ...old, id: randomUUID(), status: 'broken', failure: record } : sectionPlan(group, bindings, at));
    repairs.push(record);
    await onRepair?.(record);
  }

  if (proof.error) throw Error(proof.error);
  const fields = receipt.fields = proof.value;
  const actions = new Map(receipt.steps.map(step => [step.id, step]));
  const live = new Map([...initial.fields, ...current.fields].map(field => [field.id, field]));
  receipt.needDetails = [];
  for (const field of fields.filter(field => !field.match)) {
    const step = actions.get(field.id);
    const control = live.get(field.id);
    const known = control?.kind === 'choice' ? control.choices.map(choice => choice.label) : control?.options ?? [];
    let inspected = [];
    if (!known.length && !step?.picker?.visibleOptions?.length && inspectOptions?.(control, field)) {
      const currentControls = await actor.refresh();
      const liveControl = currentControls.find(candidate => candidate.key === control.key);
      if (liveControl) inspected = await actor.choose(liveControl, undefined, undefined, currentControls, { listOnly: true }).catch(() => []);
    }
    const options = [...new Set([...(step || known.length <= 24 ? known : []),
      ...(step?.picker?.visibleOptions ?? []), ...inspected])].filter(option => option && !/^(?:(?:please )?select|choose)(?: an? option|\s*\.{3}|…)?$/i.test(option));
    const reason = step?.error?.split('\n', 1)[0].replace(/^(?:Error:\s*)+/, '') ?? field.reason;
    receipt.needDetails.push({ id: field.id, question: /[\p{L}\p{N}]/u.test(field.label) ? field.label : 'Field ' + (field.id ?? 'without a label'),
      required: field.required, reason, ...(options.length ? { options } : {}), ...questionDetails?.(control, field) });
  }
  receipt.needs = receipt.needDetails.map(({ question, options }) => options ? `${question} Options: ${options.join(' | ')}` : question);
  const asked = fields.filter(field => field.asked !== undefined).length;
  const proven = fields.filter(field => field.match).length;
  receipt.result = { targets: fields.length, asked, proven, needs: receipt.needs.length,
    suppliedComplete: asked > 0 && asked === proven };
  receipt.timing.proof = proof.timing;
  receipt.timing.actionAndProof = actionClock();
  const process = processing();
  receipt.timing.pageToProven = { ms: +(receipt.timing.observeInfer.ms + process.ms).toFixed(2),
    start: receipt.timing.observeInfer.start, end: process.end };
  receipt.timing.modelMs = receipt.rounds.reduce((sum, round) => sum + round.timing.ms, 0);
  if (managed) {
    const activeGroups = groups.map(group => repairedGroups.get(group.name) ?? group);
    const managedSections = activeGroups.map(group => {
      const next = rebuilt.get(group.name);
      if (next) return next;
      const prior = previous?.sections.find(part => part.name === group.name);
      if (prior && group.fields.every((field, index) => same(bindings.get(field.key)?.binding, prior.fields[index].answer))) return prior;
      return sectionPlan(group, bindings, at);
    }).concat([...rebuilt.values()].filter(part => !named.has(part.name)));
    receipt.managed = { at, sections: managedSections, repairs, job: verificationJob(groups.filter(group => !repairedGroups.has(group.name)), managedSections, data) };
  }
  receipt.plan = { hash, sections: groups.map(group => ({
    name: group.name, hash: group.hash, source: entry.id, company: entry.company,
    bindings: group.fields.map(field => bindings.get(field.key)?.binding ?? null),
  })) };
}

export async function run(browser, entry, data, { mode, ask, tokenizer, reserveLoad,
  cache = emptyCache(), recipes = new Map() }) {
  await swapReady();
  const target = await benchmarkTarget(browser, entry);
  const registry = new Map();
  const focus = ['greenhouse', 'lever', 'ashby'].includes(entry.family);
  const receipt = { entry: entry.id, url: entry.url, mode, at: new Date().toISOString(), rounds: [], steps: [], timing: {}, needs: [] };
  let observed;
  let controls;
  const refresh = async (listeners = false) => {
    observed = await target.snapshot(listeners);
    controls = infer(observed, registry, { focus });
    return controls;
  };
  const actor = new Actor(entry, recipes, refresh);
  actor.optionReads = target.optionReads;
  actor.nativePickerClicks = target.nativePickerClicks;
  actor.recordValue = target.recordValue;
  actor.data = data;
  const all = clock();
  let readyClock;
  try {
    receipt.load = await reserveLoad();
    const boot = await measured(() => target.navigate());
    receipt.timing.pageLoad = boot.timing;
    readyClock = clock();
    if (boot.error) throw Error(boot.error);
    receipt.navigation = boot.value;
    const compiled = await measured(() => refresh(true));
    receipt.timing.observeInfer = compiled.timing;
    if (compiled.error) throw Error(compiled.error);
    receipt.capture = observed.capture;
    const initial = bindingFields(entry, controls, observed.nodes, data);
    if (mode === 'probe') {
      receipt.widgetDom = controls.filter(control => ['file', 'dropdown', 'choice', 'toggle'].includes(control.kind) ||
        /location|type your response|^✱$/.test(control.label.toLowerCase())).map(({ id, label, node }) => ({
        id, label, ancestry: [...parents(node)].slice(0, 5).map(parent => ({
          tag: parent.tag, attrs: parent.attrs,
          children: parent.children.filter(child => child.visible && child.type === 1).slice(0, 8)
            .map(child => ({ tag: child.tag, class: child.attrs.class, value: textOf(child, 2).slice(0, 200) })),
        })),
      }));
    }
    receipt.gate = gate(await target.inspectGate(), boot.value, initial.fields);
    receipt.view = emit(controls);
    const diagnostic = await measured(async () => {
      const [html, aria, ax] = await target.diagnostics(observed);
      return {
        tokens: { tokenizer: 'o200k_base', view: tokenizer.encode(receipt.view).length,
          html: tokenizer.encode(html).length, aria: aria === undefined ? null : tokenizer.encode(aria).length,
          htmlBytes: Buffer.byteLength(html), viewBytes: Buffer.byteLength(receipt.view) },
        coverage: coverage(initial.expected, controls, ax),
      };
    });
    receipt.timing.diagnostics = diagnostic.timing;
    if (diagnostic.error) receipt.diagnosticsError = diagnostic.error;
    else Object.assign(receipt, diagnostic.value);
    if (receipt.gate) return receipt;

    await fillCompiled({ entry, data, initial, controls, actor, receipt, cache, mode, ask,
      refresh: async () => ({ controls: await refresh(), nodes: observed.nodes }) });
  } catch (err) {
    receipt.error = String(err);
  } finally {
    if (readyClock) receipt.timing.wallAfterReady = readyClock();
    receipt.timing.total = all();
    await target.close();
    receipt.safety = await target.audit();
    if (!receipt.safety.verified) delete receipt.plan;
  }
  return receipt;
}
