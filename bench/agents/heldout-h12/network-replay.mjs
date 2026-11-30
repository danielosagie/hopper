import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export const sha256 = body => createHash('sha256').update(body).digest('hex');
export const readMethod = method => method === 'GET' || method === 'HEAD';
export function requestKey(method, raw) {
  const url = new URL(raw);
  url.hash = '';
  return method + ' ' + url.href;
}

// fetch decodes the body. Chromium must receive headers for those decoded bytes.
const omit = new Set(['alt-svc', 'connection', 'content-encoding', 'content-length', 'keep-alive',
  'transfer-encoding', 'strict-transport-security', 'set-cookie', 'set-cookie2', 'report-to', 'nel']);
export const responseHeaders = headers => Object.fromEntries([...headers].filter(([name]) => !omit.has(name.toLowerCase())));

export function openNetworkReplay(directory, entries, record) {
  return {
    replayOnly: true,
    exactRequestUrl: true,
    has(method, url) {
      const stored = entries[requestKey(method, url)];
      return readMethod(method) && Boolean(stored && !stored.ambiguous);
    },
    async read(method, url) {
      const stored = entries[requestKey(method, url)];
      if (!stored || stored.ambiguous || !readMethod(method)) {
        record({ type: 'replay-miss', method, url, reason: stored?.ambiguous ? 'ambiguous response' : 'no exact recorded response' });
        return;
      }
      let body;
      try {
        if (!/^[a-f0-9]{64}$/.test(stored.sha256)) throw Error('Invalid response digest');
        body = await readFile(join(directory, stored.sha256));
        if (sha256(body) !== stored.sha256) throw Error('Response digest mismatch');
      } catch (error) {
        record({ type: 'replay-miss', method, url, reason: error.code ?? error.message });
        return;
      }
      if (method === 'GET' && new URL(url).origin === 'https://api-geocode-earth-proxy.greenhouse.io') {
        record({ type: 'replay-lookup', method, url, status: stored.status, sha256: stored.sha256 });
      }
      return { status: stored.status, headers: stored.headers, body,
        redirect: stored.status >= 300 && stored.status < 400 && stored.headers.location ?
          new URL(stored.headers.location, url).href : undefined };
    },
  };
}

export async function fulfill(send, requestId, response) {
  if (!response) return send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' });
  return send('Fetch.fulfillRequest', { requestId, responseCode: response.status,
    responseHeaders: Object.entries(response.headers).map(([name, value]) => ({ name, value })),
    body: response.body.toString('base64') });
}
