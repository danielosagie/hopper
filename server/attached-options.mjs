import { lookup } from 'node:dns/promises';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import ipaddr from 'ipaddr.js';
import { getDomain } from 'tldts';
import { maxOptionBody } from '../extension/attached-options.js';
import { readUrl } from '../src/navigation-guard.mjs';
import { robotsAdmission, robotsUserAgent } from '../src/robots.mjs';

const jsonType = /^application\/(?:json|[\w.+-]+\+json)(?:\s*;|$)/i;
const publicAddress = address => ipaddr.parse(address).range() === 'unicast';
const privateQuery = /^(?:auth(?:orization)?|.*token|password|passcode|session(?:id)?|credential|cookie|api[-_]?key)$/i;
const domain = host => getDomain(host, { allowPrivateDomains: true });

function destination(page, raw) {
  if (typeof raw !== 'string' || raw.length > 2048) return;
  const url = readUrl(raw);
  if (!url || url.hash || [...url.searchParams.keys()].some(key => privateQuery.test(key))) return;
  const local = url.origin === page.origin && ['127.0.0.1', '[::1]'].includes(url.hostname);
  const site = domain(page.hostname);
  if (local || url.protocol === 'https:' && page.protocol === 'https:' && !url.port && site && site === domain(url.hostname)) return url;
}

// Pin DNS to the checked address and issue a fresh GET with no page credentials.
async function get(url, { headers, signal, onSend } = {}) {
  signal?.throwIfAborted();
  const local = ['127.0.0.1', '[::1]'].includes(url.hostname);
  const addresses = local ? undefined : (await lookup(url.hostname, { all: true })).filter(row => publicAddress(row.address));
  if (!local && !addresses.length) throw Error('Option host has no public address.');
  signal?.throwIfAborted();
  const request = url.protocol === 'https:' ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const pending = request(url, {
      method: 'GET', agent: false, headers, signal,
      ...(addresses && { lookup: (_host, options, callback) => {
        const { address, family } = addresses[0];
        if (options.all) callback(null, addresses);
        else callback(null, address, family);
      } }),
    }, response => {
      const chunks = [];
      let size = 0;
      response.on('data', chunk => {
        size += chunk.length;
        if (size > maxOptionBody) response.destroy(Error('Option response exceeded its size limit.'));
        else chunks.push(chunk);
      });
      response.on('error', reject);
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers,
        body: Buffer.concat(chunks).toString('utf8') }));
    });
    pending.on('error', reject);
    onSend?.();
    pending.end();
  });
}

export function attachedOptionFetcher() {
  const admit = robotsAdmission({ read: async (raw, { signal }) => {
    const result = await get(new URL(raw), { signal, headers: { 'User-Agent': robotsUserAgent } });
    return new Response([204, 205, 304].includes(result.status) ? null : result.body, { status: result.status });
  } });
  return async (pageUrl, raw, { signal, record }) => {
    const page = new URL(pageUrl);
    const url = destination(page, raw);
    if (!url) return;
    const row = { method: 'GET', url: url.origin + url.pathname, resource: 'Fetch', frozen: true,
      optionRead: true, outcome: 'blocked', source: 'attach-option' };
    record(row);
    try {
      await admit(url.href);
      const result = await get(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
        headers: { Accept: 'application/json', Origin: page.origin, 'User-Agent': robotsUserAgent },
        onSend: () => { row.outcome = 'released'; },
      });
      row.status = result.status;
      const origin = result.headers['access-control-allow-origin'];
      const type = result.headers['content-type'];
      if (url.origin !== page.origin && origin !== '*' && origin !== page.origin || !jsonType.test(type ?? '') ||
          result.status < 200 || result.status >= 300 || [204, 205].includes(result.status)) return;
      JSON.parse(result.body);
      return { status: result.status, type, body: result.body };
    } catch { return; }
  };
}
