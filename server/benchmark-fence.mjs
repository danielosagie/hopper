const submitPaths = /\/(?:submit(?:-application)?|publish|applications?(?:\/submit)?|api\/listings|createAccount|signIn)(?:\/|$)/i;
const safeRead = /^(GET|HEAD|OPTIONS)$/;
const ashbyReads = new Set(['ApiJobPosting', 'ApiJobPostingAppData', 'ApiJobPostingForApplicationRequest']);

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
    result() {
      const candidates = requests.filter(row => row.possibleSubmit);
      return { requests, submitEndpointRequests: candidates.filter(row => row.outcome !== 'blocked').length,
        submitEndpointBlocked: candidates.filter(row => row.outcome === 'blocked').length,
        writesReleased: requests.filter(row => row.outcome !== 'blocked' && !safeRead.test(row.method) && !row.bootstrap).length,
        frozenRequestsReleased: requests.filter(row => row.outcome !== 'blocked' && row.frozen).length };
    },
  };
}
