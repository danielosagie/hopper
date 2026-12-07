export const optionLookupBinding = '__fcAttachedOptionLookup';
export const optionResultBinding = '__fcAttachedOptionResult';
export const optionWindowMs = 3000;
export const maxOptionBody = 1024 * 1024;

// Synthetic responses leave the attached tab's network block in place.
export function attachedOptionReader(win, requestName, resultName) {
  const send = win[requestName];
  if (win !== win.top || typeof send !== 'function' || resultName in win) return;
  const { Promise, Request, Response, URL, TypeError } = win;
  const pending = new Map();
  let nextId = 0;
  let until = 0;
  Object.defineProperty(win, resultName, { value(id, result) {
    if (id === 0) until = win.performance.now() + result;
    else pending.get(id)?.(result);
  } });
  return (input, init) => {
    if (win.performance.now() >= until || pending.size >= 8 || init?.body != null || input?.body != null ||
        String(init?.method ?? input?.method ?? 'GET').toUpperCase() !== 'GET') return;
    let request;
    try { request = new Request(input, init); }
    catch { return; }
    const url = new URL(request.url);
    if (request.method !== 'GET' || request.body || ['navigate', 'no-cors'].includes(request.mode) ||
        request.mode === 'same-origin' && url.origin !== win.location.origin || !/^https?:$/.test(url.protocol)) return;
    const id = ++nextId;
    const { signal } = request;
    if (signal.aborted) return Promise.reject(signal.reason);
    url.hash = '';
    return new Promise((resolve, reject) => {
      const timer = win.setTimeout(() => finish(), 8000);
      function finish(result) {
        pending.delete(id);
        win.clearTimeout(timer);
        if (signal.aborted) reject(signal.reason);
        else if (!result) reject(new TypeError('Hopper blocked this network request.'));
        else resolve(new Response(result.body, {
          status: result.status, headers: { 'content-type': result.type },
        }));
      }
      pending.set(id, finish);
      try { send(JSON.stringify({ id, url: url.href })); }
      catch { finish(); }
    });
  };
}
