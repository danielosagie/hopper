import { graphqlRead } from './graphql-read.mjs';
import { fencedHeaders, optionRead, protectedRead, speculative } from '../extension/browser-policy.js';
import { commitWords, commitAttrs, looksCommit, isCommitAttribute } from './infer.mjs';

const submitPaths = /\/(?:submit(?:-application)?|publish|applications?(?:\/submit)?|api\/listings|createAccount|signIn)(?:\/|$)/i;
const safeRead = /^(GET|HEAD|OPTIONS)$/;
const cleanUrl = url => {
  try { const value = new URL(url); return value.origin + value.pathname; } catch { return String(url); }
};

export async function fence(context, entry) {
  const requests = [];
  const byRequest = new WeakMap();
  let frozen = false;
  let tearingDown = false;
  const writtenValues = new Set();
  const submitEndpoint = (url, method) => {
    const value = new URL(url);
    if (submitPaths.test(value.pathname)) return !safeRead.test(method) || !/\/application\/?$/.test(value.pathname);
    return !safeRead.test(method) && /\/apply(?:\/|$)|candidate\/|application|graphql/i.test(value.pathname);
  };
  context.on('request', request => {
    const method = request.method();
    const url = request.url();
    const graphql = method === 'POST' ? graphqlRead({ url, pageUrl: entry.url, body: request.postData(),
      headers: request.headers?.() ?? {}, resource: request.resourceType(), writtenValues }) : undefined;
    const row = { method, url: cleanUrl(url), resource: request.resourceType(), frozen, teardown: tearingDown, graphql,
      possibleSubmit: !graphql?.read && (submitEndpoint(url, method) || safeRead.test(method) && protectedRead(url)), outcome: 'observed' };
    if (entry.family === 'ashby' && frozen && method === 'POST' && row.url === 'https://jobs.ashbyhq.com/api/non-user-graphql' &&
      new URL(url).searchParams.get('op') === 'ApiAutocompleteGeoLocation') row.optionLookup = 'ApiAutocompleteGeoLocation';
    byRequest.set(request, row);
    requests.push(row);
  });
  context.on('response', response => {
    const row = byRequest.get(response.request());
    if (row && row.outcome !== 'fixture') {
      row.outcome = 'response';
      row.status = response.status();
    }
  });
  context.on('requestfailed', request => {
    const row = byRequest.get(request);
    if (row?.outcome === 'observed') row.outcome = 'failed';
  });
  await context.route('**/*', async route => {
    const request = route.request();
    const row = byRequest.get(request);
    if (tearingDown || speculative(request.headers?.() ?? {})) {
      if (row) row.outcome = 'blocked';
      return route.abort('blockedbyclient');
    }
    if (!frozen && entry.html && request.url() === entry.url && request.isNavigationRequest()) {
      if (row) row.outcome = 'fixture';
      return route.fulfill({ headers: safeHeaders({ 'content-type': 'text/html' }, true), body: entry.html });
    }
    const option = frozen && optionRead({ method: request.method(), url: request.url(), body: request.postData(),
      resource: request.resourceType() }, entry.family);
    if (!entry.html && row && !row.possibleSubmit && (option || row.graphql?.read)) {
      row.optionRead = option;
      if (entry.admitRead) {
        try { await entry.admitRead(request.url()); }
        catch {
          if (row.graphql) row.graphql.reason = 'resource policy';
          row.outcome = 'blocked';
          return route.abort('blockedbyclient');
        }
      }
      // Inspect the response without following redirects outside the allowance.
      try {
        const response = await route.fetch({ maxRedirects: 0, timeout: row.graphql?.read ? 5500 : 1100,
          ...(row.graphql?.postData ? { postData: row.graphql.postData } : {}) });
        row.status = response.status();
        if (row.status < 300 || row.status >= 400) {
          await route.fulfill({ response, headers: safeHeaders(response.headers?.() ?? {}, false) });
          return;
        }
      } catch {
        row.readFailed = true;
      }
      row.outcome = 'blocked';
      return route.abort('blockedbyclient').catch(() => {});
    }
    if (entry.html || frozen || !safeRead.test(request.method()) || row?.possibleSubmit) {
      if (row) row.outcome = 'blocked';
      return route.abort('blockedbyclient');
    }
    if (row) row.outcome = 'allowed';
    return route.continue();
  });
  await context.routeWebSocket('**/*', socket => {
    requests.push({ method: 'WEBSOCKET', url: cleanUrl(socket.url()), frozen, outcome: 'blocked' });
    return socket.close();
  });
  return {
    freeze() { frozen = true; },
    recordValue(value) { writtenValues.add(String(value).toLowerCase()); },
    teardown() { frozen = true; tearingDown = true; },
    reads() {
      return requests.filter(row => row.optionRead || row.optionLookup)
        .map(({ method, url, status, outcome, optionLookup }) => ({ method, url, status, outcome, optionLookup }));
    },
    result() {
      const candidates = requests.filter(row => row.possibleSubmit);
      return { requests: requests.slice(), teardownRequests: requests.filter(row => row.teardown).length, submitEndpointRequests: candidates.filter(row => row.outcome !== 'blocked').length,
        submitEndpointBlocked: candidates.filter(row => row.outcome === 'blocked').length,
        writesReleased: requests.filter(row => row.outcome !== 'blocked' && !safeRead.test(row.method) && !row.graphql?.read).length,
        optionReadsReleased: requests.filter(row => row.outcome === 'response' && row.optionRead).length,
        frozenRequestsReleased: requests.filter(row => row.outcome !== 'blocked' && row.frozen && !row.optionRead && !row.graphql?.read).length };
    },
  };
}

// Runs before site scripts. Rechecks the actual element path, including a shadow host.
export const clickOptions = { labelPattern: commitWords.source, attrPattern: commitAttrs.source };
export function installClickFence({ continuationKey, labelPattern, attrPattern }) {
  const counts = { submits: 0, blockedClicks: 0, continuations: 0 };
  const clicks = [];
  const label = new RegExp(labelPattern, 'i');
  const names = new RegExp(attrPattern, 'i');
  const commitTarget = target => target.submit || target.labels.some(value => label.test(value)) || target.attrs.some(value => names.test(value));
  Object.defineProperty(window, '__fcGuard', { get: () => ({
    ...counts, clicks: copy(clicks),
    commitClicks: clicks.filter(click => !click.continuation && click.targets.some(commitTarget)).length,
  }) });
  const next = /^(?:next|continue)$/i;
  let continuation;
  if (continuationKey) Object.defineProperty(window, '__fcContinue', { value(key, button, from, to) {
    const attrs = ['id', 'name', 'aria-label', 'title', 'value', 'data-test', 'data-testid', 'data-et-name'];
    if (key !== continuationKey || !from?.isConnected || !to?.isConnected || !from.hasAttribute('data-fc-step') ||
        !to.hasAttribute('data-fc-step') || !to.hidden || !from.contains(button) || from === to ||
        !button?.matches('button[type="button"][data-fc-continue]:enabled') || !button.getClientRects().length ||
        button.getAttribute('data-fc-continue') !== to.id ||
        !next.test(button.innerText.trim()) || attrs.some(name => {
          const value = button.getAttribute(name) ?? '';
          return !next.test(value) && (label.test(value) || names.test(value) || /\b(?:purchase|buy|order)\b/i.test(value));
        }) ||
        ['aria-label', 'title', 'value'].some(name => button.hasAttribute(name) && !next.test(button.getAttribute(name).trim())) ||
        ['formaction', 'formmethod', 'formtarget', 'formenctype'].some(name => button.hasAttribute(name))) return false;
    continuation = button;
    const click = counts.continuations;
    try { HTMLElement.prototype.click.call(button); }
    finally { continuation = undefined; }
    return counts.continuations === click + 1;
  } });
  const stop = event => { event.preventDefault(); event.stopImmediatePropagation(); };
  for (const method of ['submit', 'requestSubmit']) {
    Object.defineProperty(HTMLFormElement.prototype, method, { value() { counts.submits++; } });
  }
  document.addEventListener('submit', event => { counts.submits++; stop(event); }, true);
  const copy = window.structuredClone.bind(window);
  const path = Event.prototype.composedPath;
  const matches = Element.prototype.matches;
  const attribute = Element.prototype.getAttribute;
  document.addEventListener('click', event => {
    const elements = path.call(event);
    const click = { targets: [], continuation: false };
    clicks.push(click);
    for (const el of elements) {
      if (!(el instanceof Element) || !matches.call(el, 'button,input[type=submit],input[type=image],a,[role=button],[role=option],[tabindex],[onclick]') &&
        el !== elements[0]) continue;
      const target = { tag: el.localName, id: attribute.call(el, 'id'),
        submit: matches.call(el, 'input[type=submit],input[type=image],button[type=submit]') ||
          el.tagName === 'BUTTON' && el.type === 'submit' && Boolean(el.form),
        labels: [attribute.call(el, 'aria-label'), attribute.call(el, 'value'), attribute.call(el, 'title'),
          el.innerText?.trim()].filter(Boolean),
        attrs: ['id', 'name', 'data-test', 'data-testid', 'data-et-name'].map(key => attribute.call(el, key)).filter(Boolean) };
      click.targets.push(target);
      if (el === continuation && el === event.target) {
        click.continuation = true;
        counts.continuations++;
        continuation = undefined;
        continue;
      }
      if (commitTarget(target)) {
        click.continuation = false;
        counts.blockedClicks++;
        stop(event);
        return;
      }
    }
  }, true);
}

export function countCommitClicks(frame) {
  return (frame.clicks ?? []).filter(click => !click.continuation && click.targets.some(target =>
    target.submit || target.labels.some(looksCommit) || target.attrs.some(isCommitAttribute))).length +
    (frame.fixtureCommitClicks ?? 0);
}

export function safeHeaders(headers, document) {
  const values = Object.entries(headers).map(([name, value]) => ({ name, value }));
  const result = {};
  for (const { name, value } of fencedHeaders(values, document)) {
    const key = name.toLowerCase();
    result[key] = result[key] ? result[key] + ', ' + value : value;
  }
  return result;
}
