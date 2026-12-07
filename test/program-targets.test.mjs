import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attachedBrowser } from '../server/mcp-attached.mjs';
import { executeProgram } from '../server/mcp-execute.mjs';
import { usesCurrentTextMatch } from '../server/mcp-locator.mjs';
import { describeTarget, replayTarget } from '../server/program-targets.mjs';

function buttons(...names) {
  const document = { type: 9, tag: '#document', attrs: {}, children: [] };
  const main = { type: 1, tag: 'main', attrs: { 'aria-label': 'Draft' }, index: 1, parent: document, children: [] };
  document.children.push(main);
  const nodes = new Map(names.map((name, index) => {
    const node = { parent: main, type: 1, tag: 'button', attrs: {}, backend: 10 + index, index: index + 2,
      visible: true, children: [], programAccessibility: { role: 'button', name } };
    main.children.push(node);
    return ['n' + node.backend, node];
  }));
  return { nodes, entries: new Map() };
}

test('position alone cannot distinguish equivalent targets', () => {
  const old = buttons('Read memo');
  const saved = describeTarget(old, old.nodes.get('n10'));
  assert.throws(() => replayTarget(buttons('Read memo', 'Read memo'), saved), error => {
    assert.deepEqual(error.candidates.map(candidate => candidate.name), ['Read memo', 'Read memo']);
    return true;
  });
});

test('saved definition reads follow the visible term when values and order change', () => {
  function definitions(pairs) {
    const view = buttons(...pairs.map(() => ''));
    const list = view.nodes.get('n10').parent;
    list.tag = 'dl';
    const values = [...view.nodes.values()];
    list.children = pairs.flatMap(([label, value], index) => {
      const term = { type: 1, tag: 'dt', attrs: {}, parent: list, index: index * 2 + 2, visible: true,
        children: [{ type: 3, text: label, visible: true }] };
      const definition = values[index];
      definition.tag = 'dd';
      definition.index = term.index + 1;
      definition.programAccessibility.role = 'definition';
      definition.children = [{ type: 3, text: value, visible: true }];
      return [term, definition];
    });
    return view;
  }

  const original = definitions([['Destination', 'Central'], ['Route', 'W-101']]);
  const saved = describeTarget(original, original.nodes.get('n11'));
  assert.equal(saved.term, 'Route');
  assert.doesNotMatch(JSON.stringify(saved), /W-101/);

  const revised = definitions([['Route', 'E-203'], ['Zone', 'North'], ['Destination', 'Harbor']]);
  assert.equal(replayTarget(revised, saved).node, revised.nodes.get('n10'));
  const absent = definitions([['Destination', 'Harbor'], ['Zone', 'North']]);
  assert.throws(() => replayTarget(absent, saved), error => {
    assert.deepEqual(error.candidates.map(({ term }) => term).sort(), ['Destination', 'Zone']);
    return true;
  });
  const ambiguous = definitions([['Route', 'E-203'], ['Route', 'E-204']]);
  assert.throws(() => replayTarget(ambiguous, saved), /no clear match/);
});

test('pattern-based text reads use the current page matches on replay', () => {
  const selector = { by: 'text', value: { contains: '^BN-', flags: '' } };
  const first = { by: 'nth', value: 0 };
  assert.equal(usesCurrentTextMatch([selector, first], 'innerText'), true);
  assert.equal(usesCurrentTextMatch([selector, { by: 'filter', hasText: 'BN' }, first], 'textContent'), true);
  assert.equal(usesCurrentTextMatch([selector, first], 'click'), false);
  assert.equal(usesCurrentTextMatch([{ by: 'text', value: 'BN-OLD' }, first], 'innerText'), false);
});

test('saved labels match nested visible label text after the view deduplicates controls', () => {
  function labels() {
    const view = buttons('', '');
    for (const [index, node] of [...view.nodes.values()].entries()) {
      node.tag = 'label';
      node.programAccessibility.role = 'LabelText';
      node.children.push({ type: 1, tag: 'span', children: [
        { type: 3, text: index === 0 ? 'Safety briefing' : 'Escort', visible: true },
      ] });
    }
    return view;
  }

  const original = labels();
  original.entries.set('n10', { label: 'Safety briefing' });
  const expected = describeTarget(original, original.nodes.get('n10'));
  assert.equal(expected.label, 'Safety briefing');
  const revised = labels();
  assert.equal(replayTarget(revised, expected).node, revised.nodes.get('n10'));
  assert.equal(replayTarget(original, describeTarget(revised, revised.nodes.get('n10'))).node, original.nodes.get('n10'));
});

test('a button in another section cannot take over a saved action by keeping its old name', () => {
  function sections(intake, archive, archiveFirst = false) {
    const view = buttons(intake, archive);
    const main = view.nodes.get('n10').parent;
    main.children = [...view.nodes.values()].map((node, index) => {
      const name = index === 0 ? 'Intake' : 'Archive';
      const region = { parent: main, type: 1, tag: 'section', attrs: { 'aria-label': name },
        visible: true, index: node.index, backend: 20 + index, children: node.programAccessibility.name ? [node] : [] };
      node.parent = region;
      if (!region.children.length) view.nodes.delete('n' + node.backend);
      view.nodes.set('n' + region.backend, region);
      return region;
    });
    if (archiveFirst) main.children.reverse();
    main.children.forEach((region, index) => { region.index = index + 2; });
    return view;
  }

  const original = sections('Read memo', 'Review history');
  const saved = describeTarget(original, original.nodes.get('n10'));
  const revised = sections('Read note', 'Read memo', true);
  assert.equal(replayTarget(revised, saved).node, revised.nodes.get('n10'));

  const missing = sections('', 'Read memo', true);
  assert.throws(() => replayTarget(missing, saved), error => {
    assert.deepEqual(error.candidates.map(candidate => candidate.name), ['Read memo']);
    return true;
  });

  original.nodes.get('n10').attrs.id = 'read-memo';
  const moved = sections('', 'Read memo', true);
  moved.nodes.get('n11').attrs.id = 'read-memo';
  assert.equal(replayTarget(moved, describeTarget(original, original.nodes.get('n10'))).node, moved.nodes.get('n11'));
});

test('an unresolved replay step cannot be ignored by catching its error', async () => {
  const code = [
    "try { await page.getByRole('button', {name:'Read memo'}).click(); } catch {}",
    "await page.getByRole('button', {name:'Continue'}).click();",
    'return "done";',
  ].join('\n');
  const setup = { code, browser: { url: () => 'http://fixture.invalid/', viewport: () => undefined }, audit: async () => {} };
  function withView(view, handle) {
    return { ...setup, current: () => view, scriptCall: async (_name, spec, _method, _arg, step) => {
      const target = await step.resolve(view, spec);
      if (!target) {
        const node = [...view.nodes.values()].find(node => node.programAccessibility.name === spec[0].name);
        await step.observe(view, node, spec);
      }
      handle?.(spec[0].name);
    } };
  }
  const initial = await executeProgram(withView(buttons('Read memo', 'Continue')));
  assert.equal(initial.failed, undefined);
  let called = 0;
  const failed = await executeProgram({ ...withView(buttons('Inspect', 'Continue'), () => called++),
    savedTargets: initial.targets });
  assert.equal(called, 0);
  assert.match(failed.failed.error, /no clear match/);
  assert.deepEqual(failed.failed.candidates.map(item => item.name), ['Inspect', 'Continue']);
});

test('replay still checks the literal text of a visibility assertion', async () => {
  function run(name, savedTargets) {
    const view = buttons(name);
    const node = view.nodes.get('n10');
    node.tag = 'p';
    node.programAccessibility.role = 'generic';
    const code = 'await expect(page.getByText("9 matching items").filter({hasText:"matching"}).first()).toBeVisible(); return true;';
    const browser = { url: () => 'http://fixture.invalid/', viewport: () => undefined };
    return executeProgram({ code, browser, current: () => view, savedTargets, audit: async () => {},
      scriptCall: async (_command, spec, _method, _negated, _values, step) => {
        const target = await step.resolve(view, spec);
        if (!target && name !== spec[0].value) throw Error('Expected text is absent.');
        if (!target) await step.observe(view, node, spec);
        return { verified: true };
      } });
  }

  const original = await run('9 matching items');
  assert.equal(original.result, true);
  assert.equal(Object.keys(original.targets).length, 1);
  const replay = await run('11 matching items', original.targets);
  assert.match(replay.failed?.error ?? '', /Expected text is absent/);
  assert.equal(replay.rebindings.length, 0);
});

test('attached replay uses the current match of the parent locator', async () => {
  function snapshot(label) {
    const view = buttons(label, 'Read memo');
    const document = view.nodes.get('n10').parent.parent;
    document.frame = 'top';
    document.frameSlot = '0:0';
    for (const [index, node] of [...view.nodes.values()].entries()) {
      const name = index === 0 ? 'Intake' : 'Archive';
      const region = { type: 1, tag: 'section', frame: 'top', attrs: { 'aria-label': name },
        programAccessibility: { role: 'region', name }, index: index + 1, parent: document, children: [node] };
      document.children[index] = region;
      node.parent = region;
      node.frame = 'top';
      node.index = 3;
    }
    return { view, nodes: [document, ...document.children, ...view.nodes.values()] };
  }

  function execute({ view, nodes }, savedTargets) {
    const session = { navigation: { url: 'http://fixture.invalid/' }, observed: { nodes }, controls: [] };
    const browser = attachedBrowser(session, { describe: async () => {} });
    const action = async node => node.programAccessibility.name;
    return executeProgram({ browser, savedTargets, current: () => view, audit: async () => {},
      code: 'return await page.getByRole("region", {name:"Intake"}).getByRole("button", {name:"Read memo"}).click();',
      scriptCall: (_name, spec, method, arg, step) => browser.locatorOperation(spec, method, arg,
        { current: () => view, step, action }),
    });
  }
  const first = await execute(snapshot('Read memo'));
  assert.equal(first.result, 'Read memo');
  const replay = await execute(snapshot('Read note'), first.targets);
  assert.equal(replay.result, 'Read note');
  assert.equal(replay.rebindings.length, 1);
});

test('replay distinguishes a picker from its children and another field with the same placeholder', () => {
  function view(names) {
    const nodes = new Map();
    const entries = new Map();
    let index = 0;
    function element(tag, parent, attrs = {}, extra = {}) {
      const node = { tag, parent, attrs, type: 1, index: index++, visible: true, children: [], ...extra };
      parent?.children.push(node);
      return node;
    }
    const main = element('main', undefined, { 'aria-label': 'Options' });
    for (const name of names) {
      const id = name.toLowerCase();
      const field = element('div', main);
      const label = element('label', field, { for: id });
      element('#text', label, {}, { type: 3, text: name });
      const picker = element('div', field, {}, { mcpRef: name, programAccessibility: { role: 'generic', name: '' } });
      const inner = element('div', picker, {}, { mcpRef: name + ' inner', programAccessibility: picker.programAccessibility });
      element('input', inner, { id });
      for (const node of [picker, inner]) {
        nodes.set(node.mcpRef, node);
        entries.set(node.mcpRef, { label: 'Choose an option' });
      }
    }
    return { nodes, entries };
  }

  const original = view(['Layout', 'Catering']);
  const saved = describeTarget(original, original.nodes.get('Layout'));
  assert.deepEqual(saved.field, { name: 'Layout', depth: 1 });
  const revised = view(['Catering', 'Layout']);
  assert.equal(replayTarget(revised, saved).node, revised.nodes.get('Layout'));
  assert.throws(() => replayTarget(view(['Catering']), saved), /no clear match/);
});
