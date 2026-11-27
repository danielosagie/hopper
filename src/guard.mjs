const submitPaths = /\/(?:submit(?:-application)?|publish|applications?(?:\/submit)?|api\/listings|createAccount|signIn)(?:\/|$)/i;
const safeRead = /^(GET|HEAD|OPTIONS)$/;
const ashbyReads = new Set(['ApiJobPosting', 'ApiJobPostingAppData', 'ApiJobPostingForApplicationRequest']);

function optionRead(request, entry) {
  if (request.method() !== 'GET' || request.postData() || !['fetch', 'xhr'].includes(request.resourceType())) return false;
  const { origin, pathname, searchParams } = new URL(request.url());
  if (entry.family === 'lever' && new Set(['https://jobs.lever.co', 'https://jobs.eu.lever.co']).has(origin)) {
    return pathname === '/searchLocations' && searchParams.size === 1 &&
      Boolean(searchParams.get('text')) && searchParams.get('text').length <= 100;
  }
  return entry.family === 'greenhouse' &&
    origin === 'https://api-geocode-earth-proxy.greenhouse.io' && pathname === '/v1/autocomplete';
}

function ashbyBootstrap(request, entry) {
  if (entry.family !== 'ashby' || request.method() !== 'POST') return;
  const url = new URL(request.url());
  const operation = url.searchParams.get('op');
  if (url.origin !== 'https://jobs.ashbyhq.com' || url.pathname !== '/api/non-user-graphql' || !ashbyReads.has(operation)) return;
  try {
    const envelope = request.postDataJSON();
    if (envelope.operationName === operation && new RegExp('^\\s*query\\s+' + operation + '\\b').test(envelope.query)) return operation;
  } catch {}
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
    const bootstrap = ashbyBootstrap(request, entry);
    const row = { method, url: cleanUrl(url), resource: request.resourceType(), frozen, bootstrap,
      possibleSubmit: !bootstrap && submitEndpoint(url, method), outcome: 'observed' };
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
    if (!entry.html && frozen && row && !row.possibleSubmit && optionRead(request, entry)) {
      // Inspect the response without following redirects outside the allowlist.
      row.optionRead = true;
      try {
        const response = await route.fetch({ maxRedirects: 0, timeout: 1100 });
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
    if (entry.html || frozen || !safeRead.test(request.method()) && !row?.bootstrap || row?.possibleSubmit) {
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
        writesReleased: requests.filter(row => row.outcome !== 'blocked' && !safeRead.test(row.method) && !row.bootstrap).length,
        optionReadsReleased: requests.filter(row => row.outcome === 'response' && row.optionRead).length,
        frozenRequestsReleased: requests.filter(row => row.outcome !== 'blocked' && row.frozen && !row.optionRead).length };
    },
  };
}

// Runs before site scripts. Rechecks the actual element path, including a shadow host.
export function installClickFence() {
  const counts = { commitClicks: 0, submits: 0, blockedClicks: 0 };
  Object.defineProperty(window, '__fcGuard', { value: counts });
  const label = /^(?:(?:quick|easy|one.click)\s+)?(?:submit|apply|send|post(?!al)|publish|next|continue|finish|complete|confirm|save|sign\s*in|log\s*in|register|create\s+(?:an?\s+)?account|list\s+this\s+item|place\s+order|pay)(?:\b|$)/i;
  const names = /(?:^|[-_\s])(?:submit|send|post|publish|next|continue|apply|sign.?in|log.?in|register|checkout|save)(?:$|[-_\s])/i;
  const stop = event => { event.preventDefault(); event.stopImmediatePropagation(); };
  for (const method of ['submit', 'requestSubmit']) {
    Object.defineProperty(HTMLFormElement.prototype, method, { value() { counts.submits++; } });
  }
  document.addEventListener('submit', event => { counts.submits++; stop(event); }, true);
  document.addEventListener('click', event => {
    for (const el of event.composedPath()) {
      if (!(el instanceof Element) || !el.matches('button,input[type=submit],input[type=image],a,[role=button],[role=option],[tabindex],[onclick]') &&
        !event.composedPath().slice(0, 2).includes(el)) continue;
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
