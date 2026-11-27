import { graphqlRead } from './graphql-read.mjs';

const submitPaths = /\/(?:submit(?:-application)?|publish|applications?(?:\/submit)?|api\/listings|createAccount|signIn)(?:\/|$)/i;
const safeRead = /^(GET|HEAD|OPTIONS)$/;
export function isolateDocument() {
  Object.defineProperty(Navigator.prototype, 'serviceWorker', { get: () => undefined, configurable: false });
  for (const name of ['WebSocket', 'WebTransport', 'RTCPeerConnection', 'webkitRTCPeerConnection']) {
    Object.defineProperty(window, name, { value: undefined, configurable: false });
  }
}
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

const cleanUrl = url => {
  try { const value = new URL(url); return value.origin + value.pathname; } catch { return String(url); }
};

export async function fence(context, entry) {
  const requests = [];
  const byRequest = new WeakMap();
  let frozen = false;
  const submitEndpoint = (url, method) => {
    const value = new URL(url);
    if (submitPaths.test(value.pathname)) return !safeRead.test(method) || !/\/application\/?$/.test(value.pathname);
    return !safeRead.test(method) && /\/apply(?:\/|$)|candidate\/|application|graphql/i.test(value.pathname);
  };
  context.on('request', request => {
    const method = request.method();
    const url = request.url();
    const graphql = method === 'POST' ? graphqlRead({ url, pageUrl: entry.url, body: request.postData(),
      headers: request.headers?.() ?? {}, resource: request.resourceType() }) : undefined;
    const row = { method, url: cleanUrl(url), resource: request.resourceType(), frozen, graphql,
      possibleSubmit: !graphql?.read && submitEndpoint(url, method), outcome: 'observed' };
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
    if (!frozen && entry.html && request.url() === entry.url && request.isNavigationRequest()) {
      if (row) row.outcome = 'fixture';
      return route.fulfill({ contentType: 'text/html', body: entry.html });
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
          await route.fulfill({ response });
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
    reads() {
      return requests.filter(row => row.optionRead || row.optionLookup)
        .map(({ method, url, status, outcome, optionLookup }) => ({ method, url, status, outcome, optionLookup }));
    },
    result() {
      const candidates = requests.filter(row => row.possibleSubmit);
      return { requests, submitEndpointRequests: candidates.filter(row => row.outcome !== 'blocked').length,
        submitEndpointBlocked: candidates.filter(row => row.outcome === 'blocked').length,
        writesReleased: requests.filter(row => row.outcome !== 'blocked' && !safeRead.test(row.method) && !row.graphql?.read).length,
        optionReadsReleased: requests.filter(row => row.outcome === 'response' && row.optionRead).length,
        frozenRequestsReleased: requests.filter(row => row.outcome !== 'blocked' && row.frozen && !row.optionRead && !row.graphql?.read).length };
    },
  };
}

// Runs before site scripts. Rechecks the actual element path, including a shadow host.
export function installClickFence({ continuationKey } = {}) {
  const counts = { commitClicks: 0, submits: 0, blockedClicks: 0, continuations: 0 };
  Object.defineProperty(window, '__fcGuard', { value: counts });
  const label = /^(?:(?:quick|easy|one.click)\s+)?(?:submit|apply|send|post(?!al)|publish|next|continue|finish|complete|confirm|save|sign\s*in|log\s*in|register|create\s+(?:an?\s+)?account|list\s+this\s+item|place\s+order|pay)(?:\b|$)/i;
  const names = /(?:^|[-_\s])(?:submit|send|post|publish|next|continue|apply|sign.?in|log.?in|register|checkout|save)(?:$|[-_\s])/i;
  const next = /^(?:next|continue)$/i;
  const commit = /\b(?:submit|apply|send|post|publish|finish|complete|confirm|save|sign[-_ ]?in|log[-_ ]?in|register|checkout|purchase|buy|order|pay|list[-_ ]this[-_ ]item)\b/i;
  let continuation;
  if (continuationKey) Object.defineProperty(window, '__fcContinue', { value(key, button, from, to) {
    const attrs = ['id', 'name', 'aria-label', 'title', 'value', 'data-test', 'data-testid', 'data-et-name'];
    if (key !== continuationKey || !from?.isConnected || !to?.isConnected || !from.hasAttribute('data-fc-step') ||
        !to.hasAttribute('data-fc-step') || !to.hidden || !from.contains(button) || from === to ||
        !button?.matches('button[type="button"][data-fc-continue]:enabled') || !button.getClientRects().length ||
        button.getAttribute('data-fc-continue') !== to.id ||
        !next.test(button.innerText.trim()) || attrs.some(name => commit.test((button.getAttribute(name) ?? '').replaceAll('_', ' '))) ||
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
  document.addEventListener('click', event => {
    for (const el of event.composedPath()) {
      if (!(el instanceof Element) || !el.matches('button,input[type=submit],input[type=image],a,[role=button],[role=option],[tabindex],[onclick]') &&
        !event.composedPath().slice(0, 2).includes(el)) continue;
      if (el === continuation && el === event.target) {
        counts.continuations++;
        continuation = undefined;
        continue;
      }
      if (el.matches('input[type=submit],input[type=image]') ||
        el.tagName === 'BUTTON' && el.type === 'submit' && el.form ||
        [el.getAttribute('aria-label'), el.getAttribute('value'), el.innerText].some(value => label.test(value?.trim() ?? '')) ||
        ['id', 'name', 'data-test', 'data-testid', 'data-et-name'].some(key => names.test(el.getAttribute(key) ?? ''))) {
        counts.blockedClicks++;
        stop(event);
        return;
      }
    }
  }, true);
}
