const stateChange = 'unsubscribe|confirm|accept|withdraw|cancel|approve|follow|vote|like|delete|remove';
const changePart = new RegExp('^(?:' + stateChange + ')(?:$|[-_])', 'i');
const changeKey = new RegExp('^(?:' + stateChange + ')$', 'i');
const commandKey = /^(?:_?method|action|cmd|task|mutation)$/i;
const graphKey = /^(?:variables|extensions|doc[_-]?id|document[_-]?id|persisted[_-]?query(?:[_-]?hash)?|(?:sha256|document|query)?hash|query[_-]?id)$/i;
const graphDocument = /^\s*(?:(?:#[^\r\n]*|,|\uFEFF)\s*)*(?:(?:mutation|subscription)\b|(?:query|fragment)\b|\{)/i;

export function protectedRead(raw, { allowApplication = false } = {}) {
  try {
    const url = new URL(raw);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return true;
    const path = decodeURIComponent(url.pathname);
    const segments = path.split(/[\/\\;]+/).filter(Boolean);
    if (/%[\da-f]{2}/i.test(path) || segments.some((part, index) => changePart.test(part) ||
      /^(?:submit(?:-application)?|publish|createAccount|signIn)$/i.test(part) ||
      /^api\/listings(?:\/|$)/i.test(segments.slice(index, index + 2).join('/')) ||
      /^applications?$/i.test(part) && !(index === segments.length - 1 && (/^application$/i.test(part) || allowApplication)))) return true;
    const graphql = /graphql/i.test(path);
    return [...url.searchParams].some(([key, value]) => commandKey.test(key) || changeKey.test(key) ||
      /^(?:op|operation|operationName)$/i.test(key) && changePart.test(value) ||
      /^query(?:\[.*\])?$/i.test(key) && (graphql || graphDocument.test(value)) ||
      graphql && (graphKey.test(key) || /^id$/i.test(key)));
  } catch { return true; }
}

export const guardedDocument = "sandbox allow-scripts allow-same-origin; worker-src 'none'; object-src 'none'";
const excludedHeaders = /^(?:link|nel|report-to|reporting-endpoints|content-security-policy-report-only|speculation-rules|clear-site-data|x-dns-prefetch-control)$/i;
export function fencedHeaders(headers, document, shared = false) {
  return [
    ...headers.filter(({ name }) => !excludedHeaders.test(name) && !(shared && /^set-cookie2?$/i.test(name)))
      .map(header => /^content-security-policy$/i.test(header.name) ? {
        ...header, value: header.value.replace(/(?:^|;)\s*report-(?:uri|to)\s+[^;,]*/gi, ''),
      } : header),
    ...(document ? [{ name: 'Content-Security-Policy', value: guardedDocument }] : []),
    { name: 'X-DNS-Prefetch-Control', value: 'off' },
  ];
}

export function attachment(headers) {
  return headers.some(({ name, value }) => /^content-disposition$/i.test(name) && /^\s*attachment\b/i.test(value));
}

export function speculative(headers) {
  return Object.entries(headers).some(([name, value]) => /^(?:sec-purpose|purpose)$/i.test(name) && /prefetch|prerender/i.test(value));
}

// This runs at document start, and again when a parent creates an initial empty child document.
export function isolateDocument({ shared = false } = {}) {
  const seen = new WeakSet();
  function isolate(win) {
    let doc;
    try { doc = win?.document; } catch { return; }
    if (!doc || seen.has(doc) || Object.getOwnPropertyDescriptor(win, 'WebSocket')?.configurable === false) return;
    seen.add(doc);
    const hide = (object, name) => Object.defineProperty(object, name, { value: undefined, configurable: false });
    hide(win.Navigator.prototype, 'serviceWorker');
    for (const name of ['WebSocket', 'WebTransport', 'RTCPeerConnection', 'webkitRTCPeerConnection', 'BroadcastChannel',
      'Worker', 'SharedWorker']) hide(win, name);
    if (shared) {
      // Chrome can hand keepalive uploads to the browser process as the document is going away.
      const report = win.__fcTeardownAttempt;
      let leaving = false;
      win.addEventListener('pagehide', () => { leaving = true; }, { capture: true });
      const beacon = win.Navigator.prototype.sendBeacon;
      Object.defineProperty(win.Navigator.prototype, 'sendBeacon', { value(url, data) {
        if (!leaving) return Reflect.apply(beacon, this, [url, data]);
        recordAttempt(url, 'POST', 'Ping');
        return false;
      } });
      const fetch = win.fetch;
      Object.defineProperty(win, 'fetch', { value(input, options) {
        if (!leaving) return Reflect.apply(fetch, this, [input, options]);
        recordAttempt(input?.url ?? input, options?.method ?? input?.method ?? 'GET', 'Fetch');
        return win.Promise.reject(new win.TypeError('The dry tab is closing'));
      } });
      function recordAttempt(path, method, resource) {
        try {
          const url = new URL(path, doc.baseURI);
          report?.(JSON.stringify({ method: String(method).toUpperCase(), url: url.origin + url.pathname, resource }));
        } catch {}
      }
      for (const name of ['indexedDB', 'caches', 'cookieStore']) hide(win, name);
      for (const name of ['locks', 'storage', 'storageBuckets']) hide(win.Navigator.prototype, name);
      Object.defineProperty(win.Document.prototype, 'cookie', { get: () => '', set() {}, configurable: false });
      for (const name of ['localStorage', 'sessionStorage']) {
        const store = Object.create(null);
        const methods = {
          get length() { return Object.keys(store).length; },
          key: index => Object.keys(store)[index] ?? null,
          getItem: key => store[key] ?? null,
          setItem: (key, value) => { store[key] = String(value); },
          removeItem: key => { delete store[key]; },
          clear: () => { for (const key of Object.keys(store)) delete store[key]; },
        };
        const memory = new Proxy(store, {
          get: (target, key) => key in methods ? methods[key] : target[key],
          set: (target, key, value) => { target[key] = String(value); return true; },
        });
        Object.defineProperty(win, name, { value: memory, configurable: false });
      }
    }
    for (const type of [win.HTMLIFrameElement, win.HTMLFrameElement]) {
      for (const name of ['contentWindow', 'contentDocument']) {
        const getter = Object.getOwnPropertyDescriptor(type.prototype, name);
        if (!getter) continue;
        Object.defineProperty(type.prototype, name, { ...getter, configurable: false, get() {
          const value = getter.get.call(this);
          isolate(name === 'contentWindow' ? value : value?.defaultView);
          return value;
        } });
      }
    }
    const denyHint = /^(?:preconnect|dns-prefetch|prerender|prefetch)$/i;
    const withoutHints = value => String(value).split(/\s+/).filter(rel => !denyHint.test(rel)).join(' ');
    const setAttribute = win.Element.prototype.setAttribute;
    const rel = Object.getOwnPropertyDescriptor(win.HTMLLinkElement.prototype, 'rel');
    Object.defineProperty(win.HTMLLinkElement.prototype, 'rel', { ...rel, configurable: false, set(value) {
      rel.set.call(this, withoutHints(value));
    } });
    Object.defineProperty(win.Element.prototype, 'setAttribute', { value(name, value) {
      return setAttribute.call(this, name,
        this.localName === 'link' && String(name).toLowerCase() === 'rel' ? withoutHints(value) : value);
    }, configurable: false, writable: false });
    const suppressHints = node => {
      if (node?.localName !== 'link') return;
      const rel = node.getAttribute('rel');
      if (rel && rel !== withoutHints(rel)) setAttribute.call(node, 'rel', withoutHints(rel));
    };
    const prepare = node => {
      if (node?.nodeType !== 1 && node?.nodeType !== 11) return;
      suppressHints(node);
      for (const link of node.querySelectorAll('link[rel]')) suppressHints(link);
    };
    const inspectFrames = () => {
      for (let index = 0; index < win.length; index++) isolate(win[index]);
    };
    const insertion = (proto, names) => {
      for (const name of names) {
        const method = proto[name];
        if (typeof method !== 'function') continue;
        Object.defineProperty(proto, name, { configurable: false, writable: false, value(...args) {
          args.forEach(prepare);
          const result = Reflect.apply(method, this, args);
          if (win.length) inspectFrames();
          return result;
        } });
      }
    };
    insertion(win.Node.prototype, ['appendChild', 'insertBefore', 'replaceChild']);
    insertion(win.Element.prototype, ['append', 'prepend', 'before', 'after', 'replaceWith', 'replaceChildren', 'insertAdjacentElement', 'insertAdjacentHTML']);
    insertion(win.DocumentFragment.prototype, ['append', 'prepend', 'replaceChildren']);
    insertion(win.Document.prototype, ['write', 'writeln', 'append', 'prepend', 'replaceChildren']);
    for (const [proto, name] of [[win.Element.prototype, 'innerHTML'], [win.Element.prototype, 'outerHTML'], [win.ShadowRoot.prototype, 'innerHTML']]) {
      const property = Object.getOwnPropertyDescriptor(proto, name);
      Object.defineProperty(proto, name, { ...property, configurable: false, set(html) {
        property.set.call(this, html);
        if (win.length) inspectFrames();
      } });
    }
    const observer = new win.MutationObserver(records => {
      for (const record of records) {
        if (record.type === 'attributes') suppressHints(record.target);
        else record.addedNodes.forEach(prepare);
      }
      if (win.length) inspectFrames();
    });
    observer.observe(doc, { subtree: true, childList: true, attributes: true, attributeFilter: ['rel'] });
  }
  isolate(window);
}

export const channelSource = shared => '(' + isolateDocument.toString() + ')(' + JSON.stringify({ shared }) + ');';

export function optionRead({ method, url, body, resource }, family) {
  if (method !== 'GET' || body || !['fetch', 'xhr'].includes(resource.toLowerCase())) return false;
  const { origin, pathname, searchParams } = new URL(url);
  if (family === 'lever' && ['https://jobs.lever.co', 'https://jobs.eu.lever.co'].includes(origin)) {
    return pathname === '/searchLocations' && searchParams.size === 1 &&
      Boolean(searchParams.get('text')) && searchParams.get('text').length <= 100;
  }
  return family === 'greenhouse' &&
    origin === 'https://api-geocode-earth-proxy.greenhouse.io' && pathname === '/v1/autocomplete';
}
