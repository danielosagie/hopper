const paths = new Map([
  ['/fixtures/approval/listing', '/fixtures/approval/listing/publish'],
  ['/fixtures/approval/application', '/fixtures/approval/application/submit'],
]);

export function fixtureEndpoint(url, origin) {
  const page = new URL(url);
  if (page.origin !== origin || page.protocol !== 'http:' || page.hostname !== '127.0.0.1' ||
      page.username || page.password || page.hash || page.search) return;
  return paths.get(page.pathname);
}

export const fixtureExpression = (key, command) =>
  'window.__fcFixtureAction(' + JSON.stringify(key) + ',' + JSON.stringify(command) + ')';

// Installed in the main world before page scripts, only on dedicated fixture targets.
export function installFixtureAction(key, stop, counts) {
  const bind = method => Function.prototype.call.bind(method);
  const getter = (prototype, property) => bind(Object.getOwnPropertyDescriptor(prototype, property).get);
  const query = bind(Document.prototype.querySelectorAll);
  const findById = bind(Document.prototype.getElementById);
  const create = bind(Document.prototype.createElement);
  const attr = bind(Element.prototype.getAttribute);
  const rects = bind(Element.prototype.getClientRects);
  const closest = bind(Element.prototype.closest);
  const matches = bind(Element.prototype.matches);
  const contains = bind(Node.prototype.contains);
  const click = bind(HTMLElement.prototype.click);
  const rectCount = getter(DOMRectList.prototype, 'length');
  const nodeCount = getter(NodeList.prototype, 'length');
  const nodeAt = bind(NodeList.prototype.item);
  const collectionCount = getter(HTMLCollection.prototype, 'length');
  const collectionAt = bind(HTMLCollection.prototype.item);
  const children = getter(Element.prototype, 'children');
  const parent = getter(Node.prototype, 'parentElement');
  const localName = getter(Element.prototype, 'localName');
  const documentElement = getter(Document.prototype, 'documentElement');
  const markup = getter(Element.prototype, 'outerHTML');
  const text = getter(HTMLElement.prototype, 'innerText');
  const hidden = getter(HTMLElement.prototype, 'hidden');
  const associatedForm = getter(HTMLButtonElement.prototype, 'form');
  const elements = getter(HTMLFormElement.prototype, 'elements');
  const noValidate = getter(HTMLFormElement.prototype, 'noValidate');
  const input = HTMLInputElement.prototype;
  const textarea = HTMLTextAreaElement.prototype;
  const readers = [input, textarea].map(prototype =>
    ['name', 'type', 'value', 'disabled'].map(property => getter(prototype, property)));
  const eventTarget = getter(Event.prototype, 'target');
  const submitter = getter(SubmitEvent.prototype, 'submitter');
  const css = window.getComputedStyle.bind(window);
  const style = bind(CSSStyleDeclaration.prototype.getPropertyValue);
  const trim = bind(String.prototype.trim);
  const push = bind(Array.prototype.push);
  const unshift = bind(Array.prototype.unshift);
  const isArray = Array.isArray;
  const isFinite = Number.isFinite;
  const now = performance.now.bind(performance);
  const FormEntries = window.FormData;
  const entries = bind(FormEntries.prototype.entries);
  const nextEntry = bind(Object.getPrototypeOf(entries(new FormEntries(create(document, 'form')))).next);
  const find = id => findById(document, id);
  const overrides = ['name', 'formaction', 'formmethod', 'formenctype', 'formtarget', 'formnovalidate'];
  let armedClick, armedSubmit, originalControl, lastSubmit, used;
  counts.approvedClicks = counts.approvedSubmits = 0;

  function state() {
    const forms = query(document, 'form');
    const button = find('fixture-commit');
    let control;
    if (button && nodeCount(query(document, '#fixture-commit')) === 1 &&
        matches(button, 'button[type=submit]:enabled:not([aria-disabled=true])') &&
        !closest(button, '[inert]') && rectCount(rects(button)) && style(css(button), 'visibility') === 'visible') {
      const path = [];
      for (let element = button, container; (container = parent(element)); element = container) {
        const siblings = children(container);
        let index = 0;
        while (collectionAt(siblings, index) !== element) index++;
        unshift(path, [localName(element), index]);
      }
      control = { role: attr(button, 'role') || 'button', label: trim(attr(button, 'aria-label') ?? text(button)),
        locator: '#fixture-commit', structuralKey: path };
    }
    const form = nodeCount(forms) === 1 && nodeAt(forms, 0);
    let standard = !!(form && control && !attr(form, 'enctype') && !attr(form, 'target') &&
      !noValidate(form) && associatedForm(button) === form);
    for (let i = 0; standard && i < overrides.length; i++) standard = attr(button, overrides[i]) === null;
    const fields = [];
    if (form) {
      const controls = elements(form);
      for (let i = 0; i < collectionCount(controls); i++) {
        const field = collectionAt(controls, i);
        const tag = localName(field);
        if (tag === 'button') continue;
        const read = tag === 'input' ? readers[0] : tag === 'textarea' ? readers[1] : undefined;
        if (!read) { standard = false; break; }
        push(fields, [read[0](field), tag, read[1](field), read[2](field), read[3](field)]);
      }
    }
    return { url: location.href, markup: markup(documentElement(document)), control, fields,
      endpoint: form && attr(form, 'action'), method: form && attr(form, 'method'), standard };
  }

  function same(a, b) {
    if (a === b) return true;
    if (!isArray(a) || !isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!same(a[i], b[i])) return false;
    return true;
  }

  function mismatch(expected, actual) {
    if (actual.url !== expected.url) return 'page_changed';
    const a = actual.control, b = expected.control;
    if (!a || !b || find('fixture-commit') !== originalControl || a.role !== b.role || a.label !== b.label ||
        a.locator !== b.locator || !same(a.structuralKey, b.structuralKey)) return 'control_moved';
    if (actual.fields.length !== expected.fields.length) return 'page_changed';
    for (let i = 0; i < actual.fields.length; i++) {
      const x = actual.fields[i], y = expected.fields[i];
      if (x[0] !== y[0] || x[1] !== y[1] || x[2] !== y[2] || x[4] !== y[4]) return 'page_changed';
    }
    if (!same(actual.fields, expected.fields)) return 'field_changed';
    if (actual.markup !== expected.markup || !actual.standard || actual.endpoint !== expected.endpoint ||
        actual.method !== 'post') return 'page_changed';
  }

  Object.defineProperty(window, '__fcFixtureAction', { value(secret, { op, url, endpoint, expected, deadline }) {
    if (secret !== key || window !== window.top) return { error: 'commit_loopback_only' };
    if (location.href !== url) return { error: 'page_changed' };
    if (op === 'continue') {
      const next = find('fixture-next');
      const first = find('fixture-first');
      const second = find('fixture-second');
      if (!next || !first || !contains(first, next) || !second || !hidden(second) || !rectCount(rects(next)) ||
          !matches(next, 'button[type=button]:enabled') || trim(text(next)) !== 'Continue') return { error: 'page_changed' };
      armedClick = next;
      try { click(next); }
      finally { armedClick = undefined; }
      return { advanced: hidden(first) && !hidden(second) };
    }
    if (op === 'propose') {
      originalControl = find('fixture-commit');
      return { ...state(), time: now() };
    }
    if (op !== 'commit' || used || !expected) return { error: 'approval_used' };
    used = true;
    if (!isFinite(deadline) || now() >= deadline) return { error: 'approval_expired' };
    const changed = mismatch(expected, state());
    if (changed) return { error: changed };
    if (!expected.standard || expected.endpoint !== endpoint) return { error: 'page_changed' };
    if (now() >= deadline) return { error: 'approval_expired' };
    armedSubmit = { button: originalControl, form: associatedForm(originalControl), expected, deadline };
    armedClick = originalControl;
    try { click(originalControl); }
    finally { armedClick = armedSubmit = undefined; }
    return lastSubmit ?? { error: 'commit_blocked' };
  } });
  return {
    allowClick(element, event) {
      if (element !== armedClick || element !== eventTarget(event)) return false;
      armedClick = undefined;
      if (element === armedSubmit?.button) {
        counts.approvedClicks++;
        return 'approved';
      }
      counts.continuations++;
      return 'continuation';
    },
    submit(event) {
      if (!armedSubmit || eventTarget(event) !== armedSubmit.form || submitter(event) !== armedSubmit.button || !event.isTrusted) return false;
      const { form, expected, deadline } = armedSubmit;
      armedSubmit = undefined;
      stop(event);
      const error = mismatch(expected, state());
      if (error) lastSubmit = { error };
      else {
        const payload = [];
        const iterator = entries(new FormEntries(form));
        for (let row; !(row = nextEntry(iterator)).done;) push(payload, row.value);
        const changed = mismatch(expected, state());
        const wanted = [];
        for (let i = 0; i < expected.fields.length; i++) {
          const field = expected.fields[i];
          push(wanted, [field[0], field[3]]);
        }
        if (now() >= deadline) lastSubmit = { error: 'approval_expired' };
        else if (changed || !same(payload, wanted)) lastSubmit = { error: changed ?? 'field_changed' };
        else {
          counts.approvedSubmits++;
          lastSubmit = { payload };
        }
      }
      return true;
    },
  };
}
