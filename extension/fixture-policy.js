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
  const query = Document.prototype.querySelectorAll;
  const byId = Document.prototype.getElementById;
  const attr = Element.prototype.getAttribute;
  const rects = Element.prototype.getClientRects;
  const click = HTMLElement.prototype.click;
  const FormEntries = window.FormData;
  const stringify = JSON.stringify;
  const now = Date.now;
  const children = Object.getOwnPropertyDescriptor(Element.prototype, 'children').get;
  const markup = Object.getOwnPropertyDescriptor(Element.prototype, 'outerHTML').get;
  const text = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'innerText').get;
  const submitter = Object.getOwnPropertyDescriptor(SubmitEvent.prototype, 'submitter').get;
  const matches = Element.prototype.matches;
  const css = window.getComputedStyle.bind(window);
  const entries = FormEntries.prototype.entries;
  const find = id => byId.call(document, id);
  let armedClick, armedSubmit, originalControl, lastSubmit, used;
  counts.approvedClicks = counts.approvedSubmits = 0;

  function state() {
    const forms = query.call(document, 'form');
    const button = find('fixture-commit');
    let control;
    if (button && query.call(document, '#fixture-commit').length === 1 &&
        matches.call(button, 'button[type=submit]:enabled:not([aria-disabled=true])') &&
        !button.closest('[inert]') && rects.call(button).length && css(button).visibility === 'visible') {
      const path = [];
      for (let element = button; element.parentElement; element = element.parentElement) {
        path.unshift([element.localName, Array.prototype.indexOf.call(children.call(element.parentElement), element)]);
      }
      control = { role: attr.call(button, 'role') || 'button', label: (attr.call(button, 'aria-label') ?? text.call(button)).trim(),
        locator: '#fixture-commit', structuralKey: path };
    }
    const form = forms.length === 1 && forms[0];
    const fields = form && Array.from(form.elements).filter(element => !matches.call(element, 'button')).map(element => [
      element.name, element.localName, element.type, element.value, element.disabled,
    ]);
    return { url: location.href, markup: markup.call(document.documentElement), control, fields,
      endpoint: form && attr.call(form, 'action'), method: form && attr.call(form, 'method'),
      standard: Boolean(form && !attr.call(form, 'enctype') && !attr.call(form, 'target') && !form.noValidate &&
        button?.form === form && ['name', 'formaction', 'formmethod', 'formenctype', 'formtarget', 'formnovalidate']
          .every(name => !button.hasAttribute(name))) };
  }

  function mismatch(expected, actual) {
    if (actual.url !== expected.url) return 'page_changed';
    if (!actual.control || find('fixture-commit') !== originalControl ||
        ['role', 'label', 'locator', 'structuralKey'].some(name =>
          stringify(actual.control[name]) !== stringify(expected.control?.[name]))) return 'control_moved';
    const keys = fields => fields && fields.map(([name, tag, type, , disabled]) => [name, tag, type, disabled]);
    if (stringify(keys(actual.fields)) !== stringify(keys(expected.fields))) return 'page_changed';
    if (stringify(actual.fields) !== stringify(expected.fields)) return 'field_changed';
    if (actual.markup !== expected.markup || !actual.standard || actual.endpoint !== expected.endpoint ||
        actual.method !== 'post') return 'page_changed';
  }

  Object.defineProperty(window, '__fcFixtureAction', { value(secret, { op, url, endpoint, expected, expiresAt }) {
    if (secret !== key || window !== window.top) return { error: 'commit_loopback_only' };
    if (location.href !== url) return { error: 'page_changed' };
    if (op === 'continue') {
      const next = find('fixture-next');
      const first = find('fixture-first');
      const second = find('fixture-second');
      if (!next || !first?.contains(next) || !second?.hidden || !rects.call(next).length ||
          !matches.call(next, 'button[type=button]:enabled') || text.call(next).trim() !== 'Continue') return { error: 'page_changed' };
      armedClick = next;
      try { click.call(next); }
      finally { armedClick = undefined; }
      return { advanced: first.hidden && !second.hidden };
    }
    if (op === 'propose') {
      originalControl = find('fixture-commit');
      return state();
    }
    if (op !== 'commit' || used || !expected) return { error: 'approval_used' };
    used = true;
    if (!Number.isSafeInteger(expiresAt) || now() >= expiresAt) return { error: 'approval_expired' };
    const changed = mismatch(expected, state());
    if (changed) return { error: changed };
    if (!expected.standard || expected.endpoint !== endpoint) return { error: 'page_changed' };
    armedSubmit = { button: originalControl, form: originalControl.form, expected };
    armedClick = originalControl;
    try { click.call(originalControl); }
    finally { armedClick = armedSubmit = undefined; }
    return lastSubmit ?? { error: 'commit_blocked' };
  } });
  return {
    allowClick(element, event) {
      if (element !== armedClick || element !== event.target) return false;
      armedClick = undefined;
      if (element === armedSubmit?.button) {
        counts.approvedClicks++;
        return 'approved';
      }
      counts.continuations++;
      return 'continuation';
    },
    submit(event) {
      if (!armedSubmit || event.target !== armedSubmit.form || submitter.call(event) !== armedSubmit.button || !event.isTrusted) return false;
      const { form, expected } = armedSubmit;
      armedSubmit = undefined;
      stop(event);
      const error = mismatch(expected, state());
      if (error) lastSubmit = { error };
      else {
        const payload = Array.from(entries.call(new FormEntries(form)));
        const changed = mismatch(expected, state());
        const wanted = expected.fields.map(([name, , , value]) => [name, value]);
        if (changed || stringify(payload) !== stringify(wanted)) lastSubmit = { error: changed ?? 'field_changed' };
        else {
          counts.approvedSubmits++;
          lastSubmit = { payload };
        }
      }
      return true;
    },
  };
}
