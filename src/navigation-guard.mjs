import { graphqlRecipe } from './page-recipes.mjs';
import { graphqlRead } from './graphql-read.mjs';
import { isCommitAttribute, looksCommit } from './infer.mjs';
import { onNode } from './prove.mjs';
import { optionRead, optionRecipe, validOptionQuery, protectedRead, speculative } from '../extension/browser-policy.js';
import { countCommitClicks, safeHeaders } from './guard.mjs';
import { codeAdjustment, codeAdjustmentAttribute } from '../extension/click-policy.js';

const mutations = /^(?:apply|buy|bid|add to (?:cart|bag|watchlist)|make (?:an? )?offer|cart|checkout|delete|remove|edit|save|sell|post|sign[ -]?up|my account|account|watch|purchase|message seller|subscribe)\b/i;
const unsafePart = /^(?:account(?:s|access)?|auth|authenticate|login|log[-_]?in|logout|sign[-_]?in|sign[-_]?out|sign[-_]?up|sso|oauth2?|register|candidate[-_]?home|captcha|challenge|myebay|checkout|cart|buy(?:[-_]?it[-_]?now)?|bid|bestoffer|offer|add[-_]?to[-_]?(?:cart|watchlist)|watchlist|delete|remove|edit|create|save|post|sell|list[-_]?item|publish|submit(?:[-_]?application)?|application[s]?[-_]?(?:submit|create|request)|pay|payment|apply)$/i;
const unsafeKey = /^(?:_?method|action|op|cmd|operation|do|task|mutation|commit|submit|checkout|addToCart|delete|remove|save|purchase|buy|apply|publish|post|bid|offer)$/i;
const challengeHost = /(^|[.-])(?:captcha|recaptcha|hcaptcha|challenges|turnstile|auth|login|signin|accounts)([.-]|$)/i;
const atsJobId = '[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}';
export const stepSaveNeed = 'this step saves to the server; continuing needs approval';
export const actionSaveNeed = 'this action saves to the server; it needs approval';
const shoppingPagePart = /^(?:checkout|cart|basket|(?:shopping[-_]?)?bag|shopping[-_]?cart)$/i;

export function applicationLink(url) {
  const { hostname, pathname, hash } = url;
  if (/^jobs(?:\.eu)?\.lever\.co$/.test(hostname)) return new RegExp('^/[^/]+/' + atsJobId + '/apply/?$', 'i').test(pathname);
  if (hostname === 'jobs.ashbyhq.com') return new RegExp('^/[^/]+/' + atsJobId + '/application/?$', 'i').test(pathname);
  if (hostname === 'ats.rippling.com') return new RegExp('^/[^/]+/jobs/' + atsJobId + '/apply/?$', 'i').test(pathname);
  if (hostname === 'apply.workable.com') return /^\/(?:[\w-]+\/)?j\/[\da-f]+\/apply\/?$/i.test(pathname);
  if (hostname.endsWith('.teamtailor.com')) return /^\/(?:[a-z]{2}\/)?jobs\/\d+[\w-]*\/applications\/new\/?$/i.test(pathname);
  if (/\.jobs\.personio\.(?:de|com)$/.test(hostname)) return /^\/job\/\d+\/apply\/?$/i.test(pathname);
  if (hostname.endsWith('.breezy.hr')) return /^\/p\/[a-f0-9]+-[a-z0-9-]+\/apply\/?$/i.test(pathname);
  if (hostname.endsWith('.pinpointhq.com')) return /^\/(?:[a-z]{2}\/)?postings\/[a-f0-9-]+\/applications\/new\/?$/i.test(pathname);
  if (hostname.endsWith('.applytojob.com')) {
    return /^\/apply\/(?:jobs\/details\/[a-z0-9]+|[a-z0-9]+\/[a-z0-9-]+)\/?$/i.test(pathname);
  }
  return /^(?:job-)?boards\.(?:eu\.)?greenhouse\.io$/.test(hostname) &&
    (/^\/[^/]+\/jobs\/\d+\/?$/.test(pathname) && hash === '#app' ||
      pathname === '/embed/job_app' && /^\d+$/.test(url.searchParams.get('token') ?? ''));
}

export function readUrl(raw, base, { allowShoppingPage = false } = {}) {
  try {
    const url = new URL(raw, base);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || challengeHost.test(url.hostname)) return;
    const application = applicationLink(url);
    if (protectedRead(url.href, { allowApplication: application })) return;
    const path = decodeURIComponent(url.pathname);
    const segments = path.split(/[\/\\;]+/).filter(Boolean);
    if (/%[0-9a-f]{2}/i.test(path) || segments.some(part => unsafePart.test(part) &&
      !(part === 'apply' && application) && !(allowShoppingPage && shoppingPagePart.test(part)))) return;
    if ([...url.searchParams.keys()].some(key => unsafeKey.test(key))) return;
    if (unsafePart.test(decodeURIComponent(url.hash).slice(1).split(/[/?=&]/)[0])) return;
    return url;
  } catch { return undefined; }
}

export function blockedControl(label, attrs, button = false) {
  const adjustment = button && codeAdjustment.test(label);
  return !adjustment && (looksCommit(label) || mutations.test(label)) ||
    ['id', 'name', 'data-test', 'data-testid', 'data-et-name', 'aria-label', 'title', 'value']
      .some(key => !(adjustment && (['aria-label', 'title', 'value'].includes(key) ?
        codeAdjustment.test(attrs[key]) : codeAdjustmentAttribute.test(attrs[key]))) &&
        (isCommitAttribute(attrs[key]) || looksCommit(attrs[key]) || mutations.test(attrs[key] ?? '')));
}

export function paginationLink(label, attrs, href, from) {
  if (!/^\s*(?:next|prev(?:ious)?)(?: page)?\s*[»«→←]*\s*$/i.test(label) || 'download' in attrs || !href) return false;
  const target = readUrl(href, from);
  return target?.origin === new URL(from).origin &&
    (/\b(?:next|prev)\b/i.test(attrs.rel ?? '') || /\/page\/\d+\/?$/i.test(target.pathname) ||
      /^\d+$/.test(target.searchParams.get('page') ?? ''));
}

export function isEarthRenderer(launcher, destination) {
  if (!launcher) return false;
  const source = new URL(launcher);
  const target = new URL(destination);
  return source.origin === 'https://earth.google.com' && /^\/web(?:\/|$)/.test(source.pathname) &&
    target.origin === source.origin &&
    /^\/static\/(?:multi|single)-threaded\/versions\/[\w-]+\/index\.html$/.test(target.pathname) &&
    !target.search && !target.username && !target.password;
}

export async function navigationFence(context, page, root, { resolve, admit, egress, archive, signal,
  interactive = false, allowShoppingPage = interactive, admitEmbeddedRead }) {
  let expected;
  let tearingDown = false;
  let finalFrames;
  const priorFrames = [];
  const teardownRequests = [];
  const pending = new Set();
  const writtenValues = new Set();
  const optionQueries = new Set();
  const optionRequests = [];
  let documentUrl;
  let locationRecipe;
  let shoppingPage = false;
  let written = false;
  let documentVersion = 0;
  let fixtureEntry;
  const graphqlRequests = [];
  let browsing = false;
  let redirect;
  const documents = [];
  const visited = new Set();
  const admittedFrames = new WeakMap();
  let stepRead;
  const blocked = new Map();
  const released = new Map();
  let frozenAttempts = 0;
  let writeAttempts = 0;
  let localActivation = false;
  function countBlock(reason) {
    blocked.set(reason, (blocked.get(reason) ?? 0) + 1);
  }
  function abort(route, reason) {
    countBlock(reason);
    return route.abort('blockedbyclient').catch(() => {});
  }
  function recordTeardown(raw, method) {
    const url = new URL(raw);
    teardownRequests.push({ method, url: url.origin + url.pathname, outcome: 'blocked' });
    frozenAttempts++;
    return !['GET', 'HEAD'].includes(method) ? 'request method' : !readUrl(raw) ? 'protected destination' : 'teardown';
  }
  async function intercept(route) {
    const request = route.request();
    if (tearingDown) return abort(route, recordTeardown(request.url(), request.method()));
    if (speculative(request.headers())) return abort(route, 'speculative request');
    const version = documentVersion;
    const post = request.method() === 'POST';
    const write = !['GET', 'HEAD'].includes(request.method()) || request.postData();
    let frame;
    try { frame = request.frame(); }
    catch {
      if (write) writeAttempts++;
      return abort(route, 'unidentified frame');
    }
    const main = frame === page.mainFrame();
    const graphql = post && !archive && !stepRead && !localActivation && !shoppingPage ?
      graphqlRead({ url: request.url(), pageUrl: main ? documentUrl : undefined,
      body: request.postData(),
      headers: request.headers(), resource: request.resourceType(), written, writtenValues,
      recipes: fixtureEntry?.readRecipes ?? graphqlRecipe(documentUrl) }) : undefined;
    const graphRow = graphql && { url: new URL(request.url()).origin + new URL(request.url()).pathname, ...graphql, outcome: 'blocked' };
    if (graphRow) graphqlRequests.push(graphRow);
    const explicitGet = allowShoppingPage && main && request.isNavigationRequest() && request.method() === 'GET' && request.url() === expected;
    const url = graphql?.read ? new URL(request.url()) : readUrl(request.url(), undefined, { allowShoppingPage: explicitGet });
    const type = request.resourceType();
    const document = request.isNavigationRequest();
    const step = stepRead && !written && !egress && main && url?.origin === stepRead.origin ? stepRead : undefined;
    if (!browsing && !step) frozenAttempts++;
    const lookup = !browsing && !fixtureEntry?.html && url &&
      optionRead({ method: request.method(), url: url.href, body: request.postData(), resource: type }, locationRecipe, optionQueries);
    const option = lookup?.allowed && !document && main;
    const optionRow = lookup && { method: 'GET', url: url.origin + url.pathname,
      parameters: lookup.parameters, outcome: 'blocked' };
    if (optionRow) optionRequests.push(optionRow);
    if (option) optionQueries.delete(lookup.query);
    const ashbyManifest = url?.hostname === 'cdn.ashbyprd.com' &&
      /^\/frontend_non_user\/[0-9a-f]{40}\/\.vite\/manifest\.json$/.test(url.pathname);
    if (!graphql?.read && write) {
      writeAttempts++;
      return abort(route, 'request method');
    }
    // A trusted host policy can name late preview reads without reopening general page traffic.
    const admittedFrame = admittedFrames.get(frame);
    const scopedRead = Boolean(url && admitEmbeddedRead && interactive && !written && !browsing && !egress &&
      !fixtureEntry?.html && request.method() === 'GET' && frame.parentFrame() === page.mainFrame() &&
      (document ? admittedFrame?.version !== version :
        admittedFrame?.scoped && admittedFrame.version === version && new URL(admittedFrame.url).origin === url.origin &&
        ['script', 'stylesheet', 'font', 'image'].includes(type)));
    if (!url || !browsing && !step && !option && !graphql?.headers && !scopedRead) {
      return abort(route, url ? 'page frozen' : 'protected destination');
    }
    if (scopedRead) {
      try {
        if (!await admitEmbeddedRead({ pageUrl: documentUrl, url: url.href, resourceType: type })) {
          return abort(route, 'document policy');
        }
      } catch { return abort(route, 'document policy'); }
    }
    let embedded = false;
    let stepDocument = false;
    if (document) {
      if (main && request.url() === expected) expected = undefined;
      else if (step && !step.document) {
        step.document = true;
        stepDocument = true;
      } else if (interactive && (browsing || scopedRead) && !written && !egress && !fixtureEntry?.html &&
          frame.parentFrame() === page.mainFrame() && admittedFrames.get(frame)?.version !== version) {
        admittedFrames.set(frame, { version, url: url.href });
        embedded = true;
      } else {
        return abort(route, 'unsolicited navigation');
      }
    } else if (!['script', 'stylesheet', 'font', 'image', 'fetch', 'xhr'].includes(type) &&
        !(type === 'other' && (/\.m?js$/i.test(url.pathname) || ashbyManifest))) {
      return abort(route, 'resource type');
    }

    const archiveUrl = archive?.exactRequestUrl ? request.url() : option ? lookup.safeUrl : url.href;
    let admission;
    if (embedded && !scopedRead || stepDocument) {
      try { admission = await admit?.(url.href); }
      catch { return abort(route, 'document policy'); }
    }
    const active = () => !tearingDown && version === documentVersion && !signal?.aborted &&
      (browsing || step && step === stepRead || option || graphql?.read || scopedRead && !written);
    function markDocument() {
      if (stepDocument) {
        step.landed = true;
        documentUrl = url.href;
        locationRecipe = optionRecipe(documentUrl);
      }
      if (embedded && scopedRead) admittedFrames.get(frame).scoped = true;
      if (embedded || stepDocument) documents.push({ url: url.href, ...admission });
    }
    try {
      signal?.throwIfAborted();
      const saved = await archive?.read(request.method(), archiveUrl);
      if (!active()) return abort(route, 'page frozen');
      if (saved) {
        if (saved.redirect && (embedded || step)) return abort(route, 'resource redirect');
        if (saved.redirect && document) redirect = saved.redirect;
        markDocument();
        await route.fulfill({ status: saved.status, headers: embedded ? safeHeaders(saved.headers, true) : saved.headers, body: saved.body });
        if (optionRow) { optionRow.status = saved.status; optionRow.outcome = 'replay'; }
        return;
      }
      if (archive?.replayOnly) return abort(route, 'task replay missing response');
    } catch { return abort(route, 'task archive unavailable'); }

    if (!document) {
      if (fixtureEntry?.html !== undefined) return abort(route, 'offline fixture');
      if (post) {
        try { await admit?.(url.href, true); }
        catch {
          if (graphRow) graphRow.reason = 'resource policy';
          return abort(route, 'resource policy');
        }
      }
    }
    try {
      const pageEntry = document && !embedded && !stepDocument ? fixtureEntry : null;
      if (pageEntry?.html !== undefined) return await route.fulfill({ headers: safeHeaders({ 'content-type': 'text/html' }, true), body: pageEntry.html });
      if (!active()) return await abort(route, 'page frozen');
      released.set(request.method(), (released.get(request.method()) ?? 0) + 1);
      if (graphRow) graphRow.outcome = 'allowed';
      if (egress) {
        const headers = option ? { origin: new URL(documentUrl).origin, cookie: '' } : undefined;
        return await route.continue({ url: option ? lookup.safeUrl : undefined, headers });
      }
      const documentHeaders = document && !embedded ?
        { ...await request.allHeaders(), 'sec-fetch-dest': 'document' } : undefined;
      const response = await route.fetch({ maxRedirects: 0, timeout: 10000, postData: graphql?.postData,
        ...(documentHeaders ? { headers: documentHeaders } : {}),
        ...(option ? { url: lookup.safeUrl, headers: { origin: new URL(documentUrl).origin, cookie: '' } } : {}),
        ...(graphql?.headers ? { headers: graphql.headers } : {}) });
      try {
        if (optionRow) optionRow.status = response.status();
        if (response.status() >= 300 && response.status() < 400) {
          const location = response.headers().location;
          if (graphRow) graphRow.reason = 'resource redirect';
          if (!document || embedded || step || !location) return await abort(route, 'resource redirect');
          redirect = new URL(location, url).href;
          const landing = { status: 200, headers: { 'content-type': 'text/html' }, body: Buffer.alloc(0) };
          await archive?.write?.(request.method(), archiveUrl, { ...landing, redirect });
          return await route.fulfill(landing);
        }
        if (/\battachment\b/i.test(response.headers()['content-disposition'] ?? '')) return await abort(route, 'download');
        if ((embedded || step) && !active()) return await abort(route, 'page frozen');
        markDocument();
        const headers = safeHeaders(response.headers(), document);
        if (archive?.write) {
          for (const header of ['content-encoding', 'content-length', 'transfer-encoding', 'set-cookie', 'set-cookie2']) delete headers[header];
          const captured = { status: response.status(), headers, body: await response.body() };
          await archive.write(request.method(), archiveUrl, captured);
          await route.fulfill(captured);
        } else await route.fulfill({ response, headers });
        if (optionRow) optionRow.outcome = 'response';
      } finally {
        await response.dispose();
      }
    } catch {
      return abort(route, 'request failed');
    }
  }
  await context.route('**/*', route => {
    const work = intercept(route);
    pending.add(work);
    return work.finally(() => pending.delete(work));
  });

  function clickAudit() {
    return Promise.all(page.frames().map(frame => frame.evaluate(() => ({
      ...window.__fcGuard, fixtureCommitClicks: window.commitClicks ?? 0,
    })).catch(() => ({}))));
  }

  function isAdmittedFrame(frame) {
    const entry = admittedFrames.get(frame);
    return entry?.version === documentVersion && frame.url().split('#')[0] === entry.url.split('#')[0];
  }

  return {
    isAdmittedFrame,
    async activate(action) {
      const before = writeAttempts;
      localActivation = true;
      try {
        await action();
        // Observe requests issued by the event handlers before reporting the click.
        await page.evaluate(() => {});
        return writeAttempts > before ? actionSaveNeed : undefined;
      } finally {
        localActivation = false;
      }
    },
    async advance(action) {
      const oldFrames = await clickAudit();
      const step = stepRead = { origin: new URL(page.url()).origin };
      try { return await action(audit => { oldFrames[0] = audit; }); }
      finally {
        if (step.landed) priorFrames.push(...oldFrames);
        stepRead = undefined;
      }
    },
    recordValue(value) {
      const first = !written;
      written = true;
      writtenValues.add(String(value).toLowerCase());
      return first && egress?.write();
    },
    async recordOptionQuery(query) {
      if (!locationRecipe || !validOptionQuery(query)) return;
      if (egress && !await egress.grant(query)) return;
      optionQueries.add(query);
      return () => {
        optionQueries.delete(query);
        return egress?.revoke();
      };
    },
    optionReads() { return optionRequests.slice(); },
    async teardown() {
      tearingDown = true;
      browsing = false;
      await egress?.freeze();
      finalFrames = await clickAudit();
      root.on('Fetch.requestPaused', ({ requestId, request }) => {
        countBlock(recordTeardown(request.url, request.method));
        const work = root.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' });
        pending.add(work);
        work.finally(() => pending.delete(work)).catch(() => {});
      });
      await root.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] });
      if (page.url() !== 'about:blank') await page.goto('about:blank', { waitUntil: 'load', timeout: 2000 });
      while (pending.size) await Promise.allSettled(pending);
    },
    async load(raw) {
      if (written) throw Error('Navigation is closed after the first field write');
      let destination = raw;
      let networkMs = 0;
      try {
        for (let hop = 0; hop < 5; hop++) {
          const url = readUrl(destination, undefined, { allowShoppingPage: allowShoppingPage && hop === 0 });
          if (!url) throw Error('Protected navigation destination');
          documentUrl = url.href.split('#')[0];
          shoppingPage = decodeURIComponent(url.pathname).split(/[\/\\;]+/).some(part => shoppingPagePart.test(part));
          locationRecipe = optionRecipe(documentUrl);
          const sameDocument = url.hash && page.url() !== url.href && page.url().split('#')[0] === documentUrl;
          if (!interactive && !sameDocument && visited.has(documentUrl)) throw Error('Navigation already loaded this document');
          signal?.throwIfAborted();
          fixtureEntry = await resolve?.(documentUrl);
          const replay = !sameDocument && Boolean(await archive?.read('GET', documentUrl));
          if (!sameDocument && archive?.replayOnly && !replay) throw Error('task_replay_missing_document');
          const admission = replay ? { replay: true } : sameDocument || fixtureEntry?.html !== undefined ? undefined :
            egress ? await egress.browse(documentUrl) : await admit?.(documentUrl);
          if (!sameDocument) {
            visited.add(documentUrl);
            documents.push({ url: documentUrl, ...admission });
          }
          if (!sameDocument && page.url() !== 'about:blank') priorFrames.push(...await clickAudit());
          documentVersion++;
          optionQueries.clear();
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
          if (!redirect) return { url: page.url(), status: response?.status(), networkMs, fixture: fixtureEntry?.html !== undefined };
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
    hasWritten: () => written,
    freeze() { browsing = false; expected = undefined; return egress?.freeze(); },
    async audit() {
      const frames = [...priorFrames, ...(finalFrames ?? await clickAudit())];
      const commitClicks = frames.reduce((sum, frame) => sum + (interactive && typeof frame.commitClicks === 'number' ?
        frame.commitClicks + (frame.fixtureCommitClicks ?? 0) : countCommitClicks(frame)), 0);
      const blockedFormSubmits = frames.reduce((sum, frame) => sum + (frame.submits ?? 0), 0);
      const writesReleased = (released.get('POST') ?? 0) - graphqlRequests.filter(row => row.outcome === 'allowed').length;
      const continuations = frames.reduce((sum, frame) => sum + (frame.continuations ?? 0), 0);
      const blockedClicks = frames.reduce((sum, frame) => sum + (frame.blockedClicks ?? 0), 0);
      return { documents: documents.slice(), graphqlRequests: graphqlRequests.slice(), optionReads: optionRequests.slice(), blocked: Object.fromEntries(blocked),
        released: Object.fromEntries(released), teardownRequests: teardownRequests.slice(), writesReleased, writeAttempts, frozenAttempts, continuations, blockedClicks,
        clicks: frames.flatMap(frame => frame.clicks ?? []), commitClicks, blockedFormSubmits, submits: commitClicks, verified: writesReleased === 0 && commitClicks === 0 &&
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
    return { action: form.action, query: params.toString(), origin: location.origin };
  }, [query], { isolated: true });
  if (!form) throw Error('Search requires a GET form');
  const url = readUrl(form.action);
  if (!url || url.origin !== form.origin) throw Error('Protected search destination');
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
  }, [], { isolated: true });
  if (!current || blockedControl(current.label.trim(), current.attrs)) throw Error('Protected menu control');
  const opened = await onNode(candidate.node, function (label, attributes) {
    if (this.isConnected && !this.form && !this.closest('form') &&
        label === (this.getAttribute('aria-label') || this.innerText || '') &&
        JSON.stringify(attributes) === JSON.stringify(Object.fromEntries(Array.from(this.attributes, a => [a.name, a.value])))) {
      this.click();
      return true;
    }
    return false;
  }, [current.label, current.attrs], { isolated: true });
  if (!opened) throw Error('Menu changed before activation');
}
