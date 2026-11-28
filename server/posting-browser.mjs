export const commitMarker = '__hopper_commit';
export const commitHeader = 'x-hopper-commit';

export function postingEndpoint(posting, target) {
  try {
    const from = new URL(posting.url);
    const to = new URL(target);
    if (to.protocol !== 'https:' || to.username || to.password || to.hash || to.searchParams.has(commitMarker)) return false;
    return posting.submitEndpoint ? posting.submitEndpoint === to.href : from.origin === to.origin;
  } catch { return false; }
}

export function captchaRequest(url) {
  if (url.protocol !== 'https:') return;
  if (['www.google.com', 'www.recaptcha.net'].includes(url.hostname) && !url.port) {
    if (/^\/recaptcha\/(api2|enterprise)\/bframe$/.test(url.pathname)) return 'challenge';
    if (/^\/recaptcha\/(api2|enterprise)\/reload$/.test(url.pathname)) return 'token';
  }
  if (/(^|\.)(?:hcaptcha\.com|challenges\.cloudflare\.com)$/.test(url.hostname)) return 'challenge';
}

export function invisibleCaptchaFrame(raw, reload) {
  try {
    const frame = new URL(raw);
    return frame.origin === reload.origin && frame.searchParams.get('size') === 'invisible' &&
      frame.pathname === reload.pathname.replace(/\/reload$/, '/anchor') &&
      frame.searchParams.get('k') && frame.searchParams.get('k') === reload.searchParams.get('k');
  } catch { return false; }
}

// These functions are serialized into Chromium. Capture the DOM methods before site scripts run.
export function postingChallengeReader() {
  const bind = fn => Function.prototype.call.bind(fn);
  const get = (p, name) => bind(Object.getOwnPropertyDescriptor(p, name).get);
  const query = bind(Document.prototype.querySelectorAll);
  const rect = bind(Element.prototype.getBoundingClientRect);
  const getStyle = window.getComputedStyle.bind(window);
  const style = bind(CSSStyleDeclaration.prototype.getPropertyValue);
  const attr = bind(Element.prototype.getAttribute);
  const local = get(Element.prototype, 'localName');
  const body = get(Document.prototype, 'body');
  const text = get(HTMLElement.prototype, 'innerText');
  const size = get(NodeList.prototype, 'length');
  const item = bind(NodeList.prototype.item);
  const test = bind(RegExp.prototype.test);
  const width = get(DOMRectReadOnly.prototype, 'width');
  const height = get(DOMRectReadOnly.prototype, 'height');
  return () => {
    const nodes = query(document,
      '#challenge-stage,#challenge-form,[data-captcha-challenge],.h-captcha,.cf-turnstile,.g-recaptcha:not([data-size=invisible]):not(button):not(input),iframe');
    for (let i = 0; i < size(nodes); i++) {
      const node = item(nodes, i);
      const box = rect(node);
      const css = getStyle(node);
      if (width(box) <= 0 || height(box) <= 0 || style(css, 'visibility') === 'hidden' || style(css, 'display') === 'none') continue;
      if (local(node) !== 'iframe') return true;
      const src = attr(node, 'src') ?? '';
      const title = attr(node, 'title') ?? '';
      if (test(/captcha challenge|challenge to verify/i, title) ||
          test(/\/recaptcha\/(?:api2|enterprise)\/bframe|hcaptcha\.com|challenges\.cloudflare\.com/i, src) ||
          test(/\/recaptcha\/(?:api2|enterprise)\/anchor/, src) && !test(/[?&]size=invisible(?:&|$)/, src)) return true;
    }
    const content = body(document);
    return !!(content && test(/verify (?:that )?you are human|complete (?:the )?captcha|are you a robot/i, text(content)));
  };
}

export function confirmationState(challenge) {
  const text = (document.body?.innerText ?? '').split(/\n/).map(line => line.trim()).filter(Boolean);
  const positives = /^(?:thank you for (?:applying(?: to [\p{L}\p{N} .&'-]{1,100})?|your application)[.!]?|(?:your )?application (?:has been |was )?(?:successfully )?(?:submitted|received|sent)(?: successfully)?[.!]?|we(?: have|['’]ve)? received your application[.!]?)$/iu;
  return { url: location.href, challenge: challenge(), messages: [...new Set(text.filter(line => positives.test(line)))].slice(0, 10) };
}

export function installPostingAction(key, counts, challenge, marker, header) {
  const bind = fn => Function.prototype.call.bind(fn);
  const get = (p, name) => bind(Object.getOwnPropertyDescriptor(p, name).get);
  const set = (p, name) => bind(Object.getOwnPropertyDescriptor(p, name).set);
  const attr = bind(Element.prototype.getAttribute);
  const has = bind(Element.prototype.hasAttribute);
  const put = bind(Element.prototype.setAttribute);
  const matches = bind(Element.prototype.matches);
  const rects = bind(Element.prototype.getClientRects);
  const rectCount = get(DOMRectList.prototype, 'length');
  const parent = get(Node.prototype, 'parentElement');
  const connected = get(Node.prototype, 'isConnected');
  const outerHTML = get(Element.prototype, 'outerHTML');
  const docElement = get(Document.prototype, 'documentElement');
  const base = get(Node.prototype, 'baseURI');
  const create = bind(Document.prototype.createElement);
  const append = bind(Node.prototype.appendChild);
  const remove = bind(Node.prototype.removeChild);
  const shadow = bind(Element.prototype.attachShadow);
  const local = get(Element.prototype, 'localName');
  const children = get(Element.prototype, 'children');
  const item = bind(HTMLCollection.prototype.item);
  const length = get(HTMLCollection.prototype, 'length');
  const asText = get(HTMLElement.prototype, 'innerText');
  const buttonType = get(HTMLButtonElement.prototype, 'type');
  const formFor = get(HTMLButtonElement.prototype, 'form');
  const formFields = get(HTMLFormElement.prototype, 'elements');
  const inputType = get(HTMLInputElement.prototype, 'type');
  const inputForm = get(HTMLInputElement.prototype, 'form');
  const fileList = get(HTMLInputElement.prototype, 'files');
  const setFiles = set(HTMLInputElement.prototype, 'files');
  const fileAt = bind(FileList.prototype.item);
  const fileCount = get(FileList.prototype, 'length');
  const fileName = get(File.prototype, 'name');
  const blobSize = get(Blob.prototype, 'size');
  const blobType = get(Blob.prototype, 'type');
  const whenChanged = get(File.prototype, 'lastModified');
  const checked = get(HTMLInputElement.prototype, 'checked');
  const inputValue = get(HTMLInputElement.prototype, 'value');
  const textValue = get(HTMLTextAreaElement.prototype, 'value');
  const optionValue = get(HTMLOptionElement.prototype, 'value');
  const optionSelected = get(HTMLOptionElement.prototype, 'selected');
  const options = get(HTMLSelectElement.prototype, 'options');
  const eventTarget = get(Event.prototype, 'target');
  const submitter = get(SubmitEvent.prototype, 'submitter');
  const trusted = bind(Object.getOwnPropertyDescriptor(new Event('submit'), 'isTrusted').get);
  const cancelled = get(Event.prototype, 'defaultPrevented');
  const cancel = bind(Event.prototype.preventDefault);
  const click = bind(HTMLElement.prototype.click);
  const submit = bind(HTMLFormElement.prototype.submit);
  const getStyle = window.getComputedStyle.bind(window);
  const visibility = bind(CSSStyleDeclaration.prototype.getPropertyValue);
  const trim = bind(String.prototype.trim);
  const push = bind(Array.prototype.push);
  const unshift = bind(Array.prototype.unshift);
  const arrays = Array.isArray;
  const test = bind(RegExp.prototype.test);
  const uppercase = bind(String.prototype.toUpperCase);
  const readBlob = bind(Blob.prototype.arrayBuffer);
  const digest = crypto.subtle?.digest.bind(crypto.subtle);
  const Bytes8 = Uint8Array;
  const numberText = bind(Number.prototype.toString);
  const parse = JSON.parse;
  const stringify = JSON.stringify;
  const entries = Object.entries;
  const define = Object.defineProperty;
  const Url = URL;
  const urlHref = get(URL.prototype, 'href');
  const setHash = set(URL.prototype, 'hash');
  const urlParams = get(URL.prototype, 'searchParams');
  const paramsSet = bind(URLSearchParams.prototype.set);
  const Params = URLSearchParams;
  const addParam = bind(Params.prototype.append);
  const paramsEntries = bind(Params.prototype.entries);
  const Form = FormData;
  const formAppend = bind(Form.prototype.append);
  const formEntries = bind(Form.prototype.entries);
  const nextForm = bind(Object.getPrototypeOf(formEntries(new Form())).next);
  const nextParam = bind(Object.getPrototypeOf(paramsEntries(new Params())).next);
  const Data = DataTransfer;
  const transferItems = get(Data.prototype, 'items');
  const transferFiles = get(Data.prototype, 'files');
  const addFile = bind(DataTransferItemList.prototype.add);
  const fetch = window.fetch.bind(window);
  const xhr = XMLHttpRequest.prototype;
  const open = bind(xhr.open);
  const send = bind(xhr.send);
  const setHeader = bind(xhr.setRequestHeader);
  const map = new WeakMap();
  const lookup = bind(WeakMap.prototype.get);
  const remember = bind(WeakMap.prototype.set);
  const own = Object.hasOwn;
  const now = performance.now.bind(performance);
  const finite = Number.isFinite;
  const top = window.top === window;
  const requestPromise = Promise.reject.bind(Promise);
  const then = bind(Promise.prototype.then);
  const ErrorType = TypeError;
  let retained, active, used;
  counts.approvedClicks = counts.approvedSubmits = 0;

  function snapshot(button, afterClick = false) {
    if (!top || !button || !connected(button)) return;
    const isInput = local(button) === 'input';
    if ((!isInput && local(button) !== 'button') ||
        (isInput ? inputType(button) !== 'submit' : !test(/^(submit|button)$/, buttonType(button)))) return;
    if (!afterClick && (!matches(button, ':enabled:not([aria-disabled=true])') || !rectCount(rects(button)) ||
        visibility(getStyle(button), 'visibility') !== 'visible')) return;
    const form = isInput ? inputForm(button) : formFor(button);
    if (!form || has(form, 'target') || has(form, 'novalidate') || has(button, 'name') ||
        has(button, 'formtarget') || has(button, 'formmethod') || has(button, 'formaction') ||
        has(button, 'formenctype') || has(button, 'formnovalidate') ||
        (attr(form, 'method') ?? '').toLowerCase() !== 'post') return;
    const enctype = attr(form, 'enctype') ?? 'application/x-www-form-urlencoded';
    if (enctype !== 'application/x-www-form-urlencoded' && enctype !== 'multipart/form-data') return;
    const action = attr(form, 'action') ?? location.href;
    const destination = new Url(action, base(form));
    setHash(destination, '');
    const declared = attr(form, 'data-submit-endpoint');
    const endpoint = declared ? urlHref(new Url(declared, base(form))) : urlHref(destination);
    const native = endpoint === urlHref(destination);
    const path = [];
    for (let node = button, container; (container = parent(node)); node = container) {
      const siblings = children(container);
      let index = 0;
      while (item(siblings, index) !== node) index++;
      unshift(path, [local(node), index]);
    }
    const control = { role: 'button', label: trim(attr(button, 'aria-label') ?? (isInput ? inputValue(button) : asText(button))),
      locator: path, structuralKey: path };
    const fields = [];
    const parts = [];
    const refs = [];
    const nodes = formFields(form);
    for (let i = 0; i < length(nodes); i++) {
      const node = item(nodes, i);
      const tag = local(node);
      if (tag === 'button' || tag === 'fieldset' || tag === 'output') continue;
      if (tag !== 'input' && tag !== 'textarea' && tag !== 'select' || has(node, 'dirname')) return;
      if (!matches(node, ':enabled')) continue;
      const type = tag === 'input' ? inputType(node) : tag;
      if (type === 'password' || type === 'image') return;
      if (type === 'submit' || type === 'reset' || type === 'button') continue;
      const name = attr(node, 'name');
      if (!name) continue;
      if (type === 'file') {
        const files = fileList(node);
        const shown = [];
        for (let j = 0; j < fileCount(files); j++) {
          const file = fileAt(files, j);
          push(shown, [fileName(file), blobSize(file), blobType(file), whenChanged(file)]);
          push(refs, file);
          push(parts, [name, file]);
        }
        push(fields, [name, tag, type, shown]);
        continue;
      }
      let value;
      if (tag === 'select') {
        const choices = options(node);
        value = [];
        for (let j = 0; j < length(choices); j++) {
          const option = item(choices, j);
          if (optionSelected(option) && matches(option, ':enabled')) {
            push(value, optionValue(option));
            push(parts, [name, optionValue(option)]);
          }
        }
      } else {
        value = tag === 'textarea' ? textValue(node) : inputValue(node);
        if ((type === 'checkbox' || type === 'radio') && !checked(node)) value = null;
        if (value !== null) push(parts, [name, value]);
      }
      push(fields, [name, tag, type, value]);
    }
    return { form, button, parts, refs, view: { url: location.href, markup: outerHTML(docElement(document)),
      control, fields, endpoint, method: 'post', standard: true, enctype, native } };
  }

  function equal(a, b) {
    if (a === b) return true;
    if (!arrays(a) || !arrays(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!equal(a[i], b[i])) return false;
    return true;
  }

  function changed(button, expected, afterClick = false) {
    const current = snapshot(button, afterClick);
    if (!current || current.button !== retained.button || current.form !== retained.form ||
        !afterClick && current.view.control.label !== expected.control.label || !equal(current.view.control.locator, expected.control.locator)) return 'control_moved';
    if (current.view.url !== expected.url || current.view.endpoint !== expected.endpoint ||
        current.view.enctype !== expected.enctype || current.view.native !== expected.native) return 'page_changed';
    if (!equal(current.view.fields, expected.fields) || current.refs.length !== retained.refs.length) return 'field_changed';
    for (let i = 0; i < current.refs.length; i++) if (current.refs[i] !== retained.refs[i]) return 'field_changed';
    if (!afterClick && current.view.markup !== expected.markup) return 'page_changed';
  }

  function validWindow() {
    if (!active?.click || active.error) return false;
    if (now() >= active.deadline) active.error = 'approval_expired';
    else if (challenge()) active.error = 'captcha_interactive';
    return !active.error;
  }

  function payload(body) {
    try {
      const iterator = formEntries(body);
      return { body: canonical(iterator, nextForm, new Form(), formAppend) };
    } catch {}
    try {
      const iterator = paramsEntries(body);
      return { body: canonical(iterator, nextParam, new Params(), addParam) };
    } catch {}
    if (typeof body !== 'string') return;
    try {
      const parsed = parse(body);
      if (!parsed || arrays(parsed) || typeof parsed !== 'object') return;
      const pairs = entries(parsed);
      if (pairs.length !== retained.parts.length) return;
      let json = '{';
      for (let i = 0; i < pairs.length; i++) {
        const pair = retained.parts[i];
      const name = pair[0], value = pair[1];
        if (!own(parsed, name) || parsed[name] !== value || typeof value !== 'string') return;
        json += (i ? ',' : '') + stringify(name) + ':' + stringify(value);
      }
      return { body: json + '}', type: 'application/json' };
    } catch {}
  }

  function canonical(iterator, next, result, add) {
    const supplied = [];
    for (let row; !(row = next(iterator)).done;) push(supplied, row.value);
    if (supplied.length !== retained.parts.length) return;
    // Use the approved values and File objects when building the outgoing body.
    for (let i = 0; i < supplied.length; i++) {
      const pair = retained.parts[i];
      const name = pair[0], value = pair[1];
      if (supplied[i][0] !== name || supplied[i][1] !== value) return;
      add(result, name, value);
    }
    return result;
  }

  function request(url, method, body) {
    if (!validWindow() || method !== 'POST' || url !== retained.view.endpoint || active.sent) return;
    active.error = changed(retained.button, retained.view, true);
    if (active.error) return;
    const approved = payload(body);
    if (!approved?.body) {
      active.error = 'commit_body_mismatch';
      return;
    }
    active.sent = true;
    return { ...approved, nonce: active.nonce };
  }

  // A callback registered by the click can continue the same one-shot submission.
  define(Promise.prototype, 'then', { value(onValue, onError) {
    const click = active;
    if (!click?.click || click.sent) return then(this, onValue, onError);
    click.pending = true;
    const duringClick = callback => typeof callback === 'function' ? value => {
      if (active || click.sent || now() >= click.deadline) return callback(value);
      active = click;
      try { return callback(value); }
      finally { active = undefined; }
    } : callback;
    return then(this, duringClick(onValue), duringClick(onError));
  } });
  define(window, 'fetch', { value(url, options) {
    if (!active?.click) return fetch(url, options);
    if (typeof url !== 'string' || typeof options?.method !== 'string') return requestPromise(new ErrorType('Hopper blocked a commit request.'));
    const href = urlHref(new Url(url, location.href));
    const released = request(href, uppercase(options.method), options.body);
    if (!released) return requestPromise(new ErrorType('Hopper blocked a commit request.'));
    const target = new Url(href);
    paramsSet(urlParams(target), marker, released.nonce);
    return fetch(urlHref(target), { method: 'POST', body: released.body, redirect: 'error',
      ...(released.type && { headers: { 'Content-Type': released.type } }) });
  } });
  define(xhr, 'open', { value(method, url, ...rest) {
    const result = open(this, method, url, ...rest);
    const eligible = typeof method === 'string' && typeof url === 'string' && rest[0] !== false && rest.length <= 1;
    remember(map, this, eligible ? [uppercase(method), urlHref(new Url(url, location.href))] : []);
    return result;
  } });
  define(xhr, 'send', { value(body) {
    if (!active?.click) return send(this, body);
    const details = lookup(map, this);
    const released = details && request(details[1], details[0], body);
    if (!released) throw new ErrorType('Hopper blocked a commit request.');
    if (released.type) setHeader(this, 'Content-Type', released.type);
    setHeader(this, header, released.nonce);
    return send(this, released.body);
  } });

  function nativeSubmit() {
    const container = create(document, 'div');
    put(container, 'hidden', '');
    const root = shadow(container, { mode: 'closed' });
    const form = create(document, 'form');
    const url = new Url(retained.view.endpoint);
    paramsSet(urlParams(url), marker, active.nonce);
    put(form, 'action', urlHref(url));
    put(form, 'method', 'post');
    put(form, 'accept-charset', 'UTF-8');
    put(form, 'enctype', retained.view.enctype);
    for (let i = 0; i < retained.parts.length; i++) {
      const pair = retained.parts[i];
      const name = pair[0], value = pair[1];
      const field = create(document, 'input');
      put(field, 'name', name);
      if (typeof value === 'string') {
        put(field, 'type', 'hidden');
        put(field, 'value', value);
      } else {
        const data = new Data();
        addFile(transferItems(data), value);
        put(field, 'type', 'file');
        setFiles(field, transferFiles(data));
      }
      append(form, field);
    }
    append(root, form);
    const parent = docElement(document);
    append(parent, container);
    try { submit(form); }
    finally { remove(parent, container); }
    active.sent = true;
  }

  function finishSubmit(event) {
    if (event !== active?.submit || cancelled(event)) return;
    active.native = true;
    cancel(event);
  }
  const addListener = window.addEventListener.bind(window);
  const removeListener = window.removeEventListener.bind(window);

  async function withFiles(state) {
    const files = [];
    for (let i = 0; i < state.refs.length; i++) {
      const file = state.refs[i];
      const bytes = new Bytes8(await digest('SHA-256', await readBlob(file)));
      let sha256 = '';
      for (let j = 0; j < bytes.length; j++) sha256 += (bytes[j] < 16 ? '0' : '') + numberText(bytes[j], 16);
      push(files, { name: fileName(file), size: blobSize(file), sha256 });
    }
    return { ...state.view, files, time: now() };
  }

  define(window, '__fcPostingAction', { value(secret, command, button) {
    if (!top || secret !== key) return { error: 'commit_blocked' };
    if (command.op === 'challenge') return { challenge: challenge() };
    if (command.op === 'propose') {
      if (challenge()) return { error: 'captcha_interactive' };
      retained = snapshot(button);
      return retained ? withFiles(retained) : { error: 'commit_form_unsupported' };
    }
    if (command.op !== 'commit' || !retained || used) return { error: 'approval_used' };
    used = true;
    if (!finite(command.deadline) || now() >= command.deadline) return { error: 'approval_expired' };
    if (challenge()) return { error: 'captcha_interactive' };
    const before = changed(retained.button, command.expected);
    if (before) return { error: before };
    active = { deadline: command.deadline, nonce: command.nonce };
    addListener('submit', finishSubmit);
    try {
      click(retained.button);
      if (!active.sent && active.native && retained.view.native && validWindow()) {
        active.error = changed(retained.button, command.expected, true);
        if (!active.error) nativeSubmit();
      }
      return { clicked: Boolean(active.click), initiated: Boolean(active.sent || active.pending), error: active.error };
    } finally {
      removeListener('submit', finishSubmit);
      active = undefined;
    }
  } });

  return {
    allowClick(element, event) {
      if (!active || active.click || element !== retained.button || eventTarget(event) !== element) return false;
      active.click = true;
      counts.approvedClicks++;
      return 'approved';
    },
    submit(event) {
      if (!active?.click || active.submit || eventTarget(event) !== retained.form || submitter(event) !== retained.button ||
          !trusted(event)) return false;
      active.submit = event;
      counts.approvedSubmits++;
      return true;
    },
  };
}
