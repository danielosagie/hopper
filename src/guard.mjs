export { clickOptions, clickFenceSource } from '../extension/click-policy.js';
import { graphqlRead } from './graphql-read.mjs';
import { fencedHeaders, optionRead, optionRecipe, validOptionQuery, protectedRead, speculative } from '../extension/browser-policy.js';
import { looksCommit, isCommitAttribute } from './infer.mjs';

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
  const optionQueries = new Set();
  let written = false;
  const submitEndpoint = (url, method) => {
    const value = new URL(url);
    if (submitPaths.test(value.pathname)) return !safeRead.test(method) || !/\/application\/?$/.test(value.pathname);
    return !safeRead.test(method) && /\/apply(?:\/|$)|candidate\/|application|graphql/i.test(value.pathname);
  };
  context.on('request', request => {
    const method = request.method();
    const url = request.url();
    const graphql = method === 'POST' ? graphqlRead({ url, pageUrl: entry.url, body: request.postData(),
      headers: request.headers?.() ?? {}, resource: request.resourceType(), written, writtenValues, recipes: entry.readRecipes }) : undefined;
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
    const lookup = frozen && optionRead({ method: request.method(), url: request.url(), body: request.postData(),
      resource: request.resourceType() }, optionRecipe(entry.url), optionQueries);
    const option = Boolean(lookup?.allowed);
    if (option) optionQueries.delete(lookup.query);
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
    if (entry.html || frozen || written || !safeRead.test(request.method()) || row?.possibleSubmit) {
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
    recordValue(value) { written = true; writtenValues.add(String(value).toLowerCase()); },
    recordOptionQuery(query) {
      if (!validOptionQuery(query)) return;
      optionQueries.add(query);
    },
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

export function countCommitClicks(frame) {
  return (frame.clicks ?? []).filter(click => !click.continuation && !click.approved && click.targets.some(target =>
    target.submit || target.ambiguous || target.labels.some(looksCommit) || target.attrs.some(isCommitAttribute))).length +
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
