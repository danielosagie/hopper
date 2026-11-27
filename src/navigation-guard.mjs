import { graphqlRead } from './graphql-read.mjs';
import { isCommitAttribute, looksCommit } from './infer.mjs';
import { onNode } from './prove.mjs';

const mutations = /^(?:apply|buy|bid|add to (?:cart|bag|watchlist)|make (?:an? )?offer|cart|checkout|delete|remove|edit|save|sell|post|sign[ -]?up|my account|account|watch|purchase|message seller|subscribe)\b/i;
const unsafePart = /^(?:account(?:s|access)?|auth|authenticate|login|log[-_]?in|logout|sign[-_]?in|sign[-_]?out|sign[-_]?up|sso|oauth2?|register|candidate[-_]?home|captcha|challenge|myebay|checkout|cart|buy(?:[-_]?it[-_]?now)?|bid|bestoffer|offer|add[-_]?to[-_]?(?:cart|watchlist)|watchlist|delete|remove|edit|create|save|post|sell|list[-_]?item|publish|submit(?:[-_]?application)?|application[s]?[-_]?(?:submit|create|request)|pay|payment|apply)$/i;
const unsafeKey = /^(?:_?method|action|op|cmd|operation|do|task|mutation|submit|checkout|addToCart|delete|remove|save|purchase|buy|apply|publish|post|bid|offer)$/i;
const challengeHost = /(^|[.-])(?:captcha|recaptcha|hcaptcha|challenges|turnstile|auth|login|signin|accounts)([.-]|$)/i;
const atsJobId = '[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}';

export function applicationLink(url) {
  const { hostname, pathname, hash } = url;
  if (/^jobs(?:\.eu)?\.lever\.co$/.test(hostname)) return new RegExp('^/[^/]+/' + atsJobId + '/apply/?$', 'i').test(pathname);
  if (hostname === 'jobs.ashbyhq.com') return new RegExp('^/[^/]+/' + atsJobId + '/application/?$', 'i').test(pathname);
  return /^(?:job-)?boards\.(?:eu\.)?greenhouse\.io$/.test(hostname) &&
    (/^\/[^/]+\/jobs\/\d+\/?$/.test(pathname) && hash === '#app' ||
      pathname === '/embed/job_app' && /^\d+$/.test(url.searchParams.get('token') ?? ''));
}

export function readUrl(raw, base) {
  try {
    const url = new URL(raw, base);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || challengeHost.test(url.hostname)) return;
    const path = decodeURIComponent(url.pathname);
    if (/%[0-9a-f]{2}/i.test(path) || path.split(/[\/\\;]+/).some((part, index, parts) =>
      unsafePart.test(part) && !(part === 'apply' && index === parts.filter(Boolean).length && applicationLink(url)))) return;
    if ([...url.searchParams.keys()].some(key => unsafeKey.test(key))) return;
    if (unsafePart.test(decodeURIComponent(url.hash).slice(1).split(/[/?=&]/)[0])) return;
    return url;
  } catch { return undefined; }
}

export function blockedControl(label, attrs) {
  return looksCommit(label) || mutations.test(label) ||
    ['id', 'name', 'data-test', 'data-testid', 'data-et-name', 'aria-label', 'title', 'value']
      .some(key => isCommitAttribute(attrs[key]) || looksCommit(attrs[key]) || mutations.test(attrs[key] ?? ''));
}

export async function navigationFence(context, page, { resolve, admit }) {
  let expected;
  let documentUrl;
  let documentVersion = 0;
  let fixtureEntry;
  const graphqlRequests = [];
  let browsing = false;
  let redirect;
  const documents = [];
  const visited = new Set();
  const blocked = new Map();
  const released = new Map();
  let frozenAttempts = 0;
  const abort = (route, reason) => {
    blocked.set(reason, (blocked.get(reason) ?? 0) + 1);
    return route.abort('blockedbyclient').catch(() => {});
  };
  await context.routeWebSocket('**/*', socket => {
    if (!browsing) frozenAttempts++;
    return socket.close();
  });
  await context.route('**/*', async route => {
    const request = route.request();
    if (!browsing) frozenAttempts++;
    const version = documentVersion;
    const post = request.method() === 'POST';
    const graphql = post ? graphqlRead({ url: request.url(), pageUrl: request.frame() === page.mainFrame() ? documentUrl : undefined,
      body: request.postData(),
      headers: request.headers(), resource: request.resourceType() }) : undefined;
    const graphRow = graphql && { url: new URL(request.url()).origin + new URL(request.url()).pathname, ...graphql, outcome: 'blocked' };
    if (graphRow) graphqlRequests.push(graphRow);
    const url = graphql?.read ? new URL(request.url()) : readUrl(request.url());
    const type = request.resourceType();
    const ashbyManifest = url?.hostname === 'cdn.ashbyprd.com' &&
      /^\/frontend_non_user\/[0-9a-f]{40}\/\.vite\/manifest\.json$/.test(url.pathname);
    if (!graphql?.read && (!['GET', 'HEAD'].includes(request.method()) || request.postData())) return abort(route, 'request method');
    if (!url || !browsing) return abort(route, url ? 'page frozen' : 'protected destination');
    if (request.isNavigationRequest()) {
      if (!expected || request.url() !== expected || request.frame() !== page.mainFrame()) {
        return abort(route, 'unsolicited navigation');
      }
      expected = undefined;
    } else if (!['script', 'stylesheet', 'font', 'fetch', 'xhr'].includes(type) &&
        !(type === 'other' && (/\.m?js$/i.test(url.pathname) || ashbyManifest))) {
      return abort(route, 'resource type');
    }

    if (!request.isNavigationRequest()) {
      if (fixtureEntry?.html !== undefined) return abort(route, 'offline fixture');
      try { await admit?.(url.href, true); }
      catch {
        if (graphRow) graphRow.reason = 'resource policy';
        return abort(route, 'resource policy');
      }
    }
    try {
      const pageEntry = request.isNavigationRequest() ? fixtureEntry : null;
      if (pageEntry?.html !== undefined) return await route.fulfill({ contentType: 'text/html', body: pageEntry.html });
      if ((!browsing && !graphql?.read) || version !== documentVersion) return await abort(route, 'page frozen');
      released.set(request.method(), (released.get(request.method()) ?? 0) + 1);
      if (graphRow) graphRow.outcome = 'allowed';
      const response = await route.fetch({ maxRedirects: 0, timeout: 10000, postData: graphql?.postData });
      try {
        if (response.status() >= 300 && response.status() < 400) {
          const location = response.headers().location;
          if (graphRow) graphRow.reason = 'resource redirect';
          if (!request.isNavigationRequest() || !location) return await abort(route, 'resource redirect');
          redirect = new URL(location, url).href;
          return await route.fulfill({ status: 200, contentType: 'text/html', body: '' });
        }
        if (/\battachment\b/i.test(response.headers()['content-disposition'] ?? '')) return await abort(route, 'download');
        return await route.fulfill({ response });
      } finally {
        await response.dispose();
      }
    } catch {
      return abort(route, 'request failed');
    }
  });

  return {
    async load(raw) {
      let destination = raw;
      let networkMs = 0;
      try {
        for (let hop = 0; hop < 5; hop++) {
          const url = readUrl(destination);
          if (!url) throw Error('Protected navigation destination');
          documentUrl = url.href.split('#')[0];
          const sameDocument = url.hash && page.url() !== url.href && page.url().split('#')[0] === documentUrl;
          if (!sameDocument && visited.has(documentUrl)) throw Error('Navigation already loaded this document');
          fixtureEntry = await resolve?.(documentUrl);
          const admission = sameDocument || fixtureEntry?.html !== undefined ? undefined : await admit?.(documentUrl);
          if (!sameDocument) {
            visited.add(documentUrl);
            documents.push({ url: documentUrl, ...admission });
          }
          documentVersion++;
          expected = documentUrl;
          redirect = undefined;
          browsing = true;
          const started = performance.now();
          let response;
          try {
            response = await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 12000 });
          } finally {
            if (!sameDocument) networkMs += performance.now() - started;
          }
          if (!redirect) return { url: page.url(), status: response?.status(), networkMs };
          destination = redirect;
        }
        throw Error('Too many navigation redirects');
      } catch (error) {
        error.networkMs = networkMs;
        throw error;
      } finally {
        expected = undefined;
      }
    },
    freeze() { browsing = false; expected = undefined; },
    async audit() {
      const frames = await Promise.all(page.frames().map(frame => frame.evaluate(() => ({
        ...window.__fcGuard, fixtureCommitClicks: window.commitClicks ?? 0,
      }))
        .catch(() => ({}))));
      const commitClicks = frames.reduce((sum, frame) => sum + (frame.commitClicks ?? 0) + (frame.fixtureCommitClicks ?? 0), 0);
      const blockedFormSubmits = frames.reduce((sum, frame) => sum + (frame.submits ?? 0), 0);
      const writesReleased = (released.get('POST') ?? 0) - graphqlRequests.filter(row => row.outcome === 'allowed').length;
      const continuations = frames.reduce((sum, frame) => sum + (frame.continuations ?? 0), 0);
      const blockedClicks = frames.reduce((sum, frame) => sum + (frame.blockedClicks ?? 0), 0);
      return { documents: documents.slice(), graphqlRequests: graphqlRequests.slice(), blocked: Object.fromEntries(blocked),
        released: Object.fromEntries(released), writesReleased, frozenAttempts, continuations, blockedClicks,
        commitClicks, blockedFormSubmits, submits: commitClicks, verified: writesReleased === 0 && commitClicks === 0 &&
          (page.url() === 'about:blank' || frames.every(frame => typeof frame.commitClicks === 'number')) };
    },
  };
}

export async function getSearchUrl(node, query) {
  const form = await onNode(node, function (term) {
    const form = this.form;
    if (!this.isConnected || this.disabled || !form || form.method !== 'get' || !this.name ||
        [...form.elements].some(el => el.type === 'submit' && el.hasAttribute('formmethod') && el.formMethod !== 'get') ||
        form.querySelector('input[type=password],input[type=file]')) return null;
    const params = new URLSearchParams();
    for (const control of form.elements) {
      if (!control.name || control.matches(':disabled') || control === this) continue;
      if (control.type === 'hidden') params.append(control.name, control.value);
      if (control.type === 'checkbox' && control.checked) params.append(control.name, control.value);
    }
    params.set(this.name, term);
    return { action: form.action, query: params.toString() };
  }, [query]);
  if (!form) throw Error('Search requires a GET form');
  const url = readUrl(form.action);
  if (!url) throw Error('Protected search destination');
  url.search = form.query;
  if (!readUrl(url.href)) throw Error('Protected search parameters');
  return url.href;
}

export async function openMenu(candidate) {
  const current = await onNode(candidate.node, function () {
    if (!this.isConnected || !this.getClientRects().length || this.matches(':disabled,a[href]') ||
        this.form || this.closest('form')) return null;
    return { label: this.getAttribute('aria-label') || this.innerText || '',
      attrs: Object.fromEntries(Array.from(this.attributes, a => [a.name, a.value])) };
  });
  if (!current || blockedControl(current.label.trim(), current.attrs)) throw Error('Protected menu control');
  const opened = await onNode(candidate.node, function (label, attributes) {
    if (this.isConnected && !this.form && !this.closest('form') &&
        label === (this.getAttribute('aria-label') || this.innerText || '') &&
        JSON.stringify(attributes) === JSON.stringify(Object.fromEntries(Array.from(this.attributes, a => [a.name, a.value])))) {
      this.click();
      return true;
    }
    return false;
  }, [current.label, current.attrs]);
  if (!opened) throw Error('Menu changed before activation');
}
