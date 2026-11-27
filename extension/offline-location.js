import { optionRead, optionRecipe, validOptionQuery } from './browser-policy.js';

function requestKey(raw) {
  const url = new URL(raw);
  url.searchParams.sort();
  return url.href;
}

// Accept bounded public JSON responses for the existing location recipes only.
export function locationResponses(page, rows) {
  const recipe = optionRecipe(page);
  if (!recipe || !Array.isArray(rows) || rows.length > 16) return [];
  const matching = new Map();
  for (const row of rows) {
    if (!row || typeof row.url !== 'string' || typeof row.body !== 'string' || row.body.length > 48_000) continue;
    const url = URL.parse(row.url);
    if (!url || url.hash || !validOptionQuery(url.searchParams.get('text'))) continue;
    const lookup = optionRead({ method: 'GET', url: url.href, resource: 'XHR' }, recipe,
      new Set([url.searchParams.get('text')]));
    if (!lookup?.allowed) continue;
    try {
      const data = JSON.parse(row.body);
      if (Array.isArray(data) || data?.type === 'FeatureCollection' && Array.isArray(data.features)) {
        matching.set(requestKey(lookup.safeUrl), row.body);
      }
    } catch { /* Leave an invalid cache entry unavailable. */ }
  }
  return [...matching];
}

function installLocalLocations(entry, rows, keyOf) {
  if (window !== top || location.href.split('#')[0] !== entry.split('#')[0]) return;
  const cache = new Map(rows);
  const pending = new WeakMap();
  const completed = new WeakMap();
  const xhr = XMLHttpRequest.prototype;
  const { open, send, abort, getResponseHeader, getAllResponseHeaders } = xhr;
  const install = (name, value) => Object.defineProperty(xhr, name, { value, writable: true, configurable: true });
  for (const [name, read] of Object.entries({
    readyState: () => 4,
    status: () => 200,
    statusText: () => 'OK',
    responseURL: result => result.url,
    response: (result, target) => target.responseType === 'json' ? JSON.parse(result.body) : result.body,
    responseText: (result, target) => {
      if (target.responseType && target.responseType !== 'text') throw new DOMException('Response is not text.', 'InvalidStateError');
      return result.body;
    },
  })) {
    const property = Object.getOwnPropertyDescriptor(xhr, name);
    Object.defineProperty(xhr, name, { ...property, get() {
      const result = completed.get(this);
      return result ? read(result, this) : property.get.call(this);
    } });
  }
  install('open', function (method, raw, async, user, password) {
    completed.delete(this);
    pending.delete(this);
    if (String(method).toUpperCase() === 'GET' && async !== false && user == null && password == null) {
      const url = URL.parse(raw, location.href);
      const body = url && cache.get(keyOf(url));
      if (body !== undefined && body !== null) pending.set(this, { url: url.href, body });
    }
    return Reflect.apply(open, this, arguments);
  });
  install('send', function (body) {
    const result = pending.get(this);
    if (!result || body != null || !['', 'text', 'json'].includes(this.responseType)) return Reflect.apply(send, this, arguments);
    queueMicrotask(() => {
      if (pending.get(this) !== result) return;
      pending.delete(this);
      completed.set(this, result);
      this.dispatchEvent(new Event('readystatechange'));
      this.dispatchEvent(new ProgressEvent('load'));
      this.dispatchEvent(new ProgressEvent('loadend'));
    });
  });
  install('abort', function () {
    pending.delete(this);
    completed.delete(this);
    return Reflect.apply(abort, this, arguments);
  });
  install('getResponseHeader', function (name) {
    if (completed.has(this)) return String(name).toLowerCase() === 'content-type' ? 'application/json' : null;
    return Reflect.apply(getResponseHeader, this, arguments);
  });
  install('getAllResponseHeaders', function () {
    if (completed.has(this)) return 'content-type: application/json\r\n';
    return Reflect.apply(getAllResponseHeaders, this, arguments);
  });
}

export function locationReplaySource(page, rows) {
  const valid = locationResponses(page, rows);
  if (valid.length) return '(' + installLocalLocations + ')(' + JSON.stringify(page) + ',' +
    JSON.stringify(valid) + ',' + requestKey + ');';
}
