import { randomUUID } from 'node:crypto';
import { auditExpression, gateExpression, hasControls, readyExpression } from '../extension/protocol-commands.js';
import { installFileProof } from '../src/file-proof.mjs';
import { graphqlRecipe } from '../src/page-recipes.mjs';
import { graphqlRead } from '../src/graphql-read.mjs';
import { clickFenceSource, clickOptions, countCommitClicks } from '../src/guard.mjs';
import { fixtureExpression } from '../extension/fixture-policy.js';
import { attachment, channelSource, fencedHeaders, guardedDocument, optionRead, optionRecipe, validOptionQuery, protectedRead, speculative } from '../extension/browser-policy.js';
import { observeSessions } from '../src/observe.mjs';
import { trackDispatchWorlds } from '../src/prove.mjs';
import { pause } from '../src/timing.mjs';
import { browserProfile } from './browser-profile.mjs';
import { captchaRequest, commitMarker, commitHeader, confirmationState, invisibleCaptchaFrame, installPostingAction, postingChallengeReader } from './posting-browser.mjs';
import { readUrl } from '../src/navigation-guard.mjs';

const reads = new Set(['GET', 'HEAD', 'OPTIONS']);
const commitPath = /\/(?:submit(?:-application)?|publish|applications?(?:\/submit)?|api\/listings|createAccount|signIn)(?:\/|$)/i;
const policySource = '(' + installFileProof + ')();' + channelSource(false);
const guardSource = clickFenceSource() + policySource;

function postingSource(key) {
  return clickFenceSource({ ...clickOptions, postingKey: key },
    `(key, stop, counts) => (${installPostingAction})(key, counts, (${postingChallengeReader})(),
      ${JSON.stringify(commitMarker)}, ${JSON.stringify(commitHeader)})`) + policySource;
}


function cleanUrl(raw) {
  const url = new URL(raw);
  const challenge = '/cdn-cgi/challenge-platform/';
  const path = url.pathname.startsWith(challenge) ? challenge : url.pathname;
  return url.origin + path;
}

function possibleSubmit(url, method) {
  return commitPath.test(url.pathname) ? !reads.has(method) || !/\/application\/?$/.test(url.pathname) :
    !reads.has(method) && /\/apply(?:\/|$)|candidate\/|application|graphql/i.test(url.pathname);
}

export async function cdpTarget(root, { close, freeze, teardown, clear, egress, shared = false, offlineLocations, fixtureKey, fixtureAction, postingKey, fetchOption, profile = browserProfile() }) {
  let entry;
  let closing;
  let tearingDown = false;
  let closingTarget = false;
  let finalFrames;
  const writtenValues = new Set();
  const optionQueries = new Set();
  let written = false;
  let frozen = false;
  let documentStatus;
  let documentFrame;
  let documentUrl;
  let pageSignal = 0;
  let wake;
  let navigationError;
  let failure;
  let commit;
  const frameUrls = new Map();
  const sessionState = () => ({ contexts: new Map(), inflight: new Map() });
  const sessions = new Map([[root, sessionState()]]);
  const requests = [];

  const allowedResources = new Set();
  const pending = new Set();
  const fail = error => {
    failure ??= String(error);
    // Keep interception installed until the tab is gone.
    close().catch(() => {});
  };
  const track = operation => {
    const work = operation.catch(fail);
    pending.add(work);
    work.finally(() => pending.delete(work));
  };
  function changed() {
    pageSignal++;
    wake?.();
  }
  function nextPageSignal(previous, interval) {
    if (pageSignal !== previous) return;
    return new Promise(resolve => {
      const timer = setTimeout(complete, interval);
      function complete() {
        clearTimeout(timer);
        wake = undefined;
        resolve();
      }
      wake = complete;
    });
  }

  const receiptOrigin = raw => {
    const { origin } = new URL(raw);
    return origin === new URL(commit.posting).origin || origin === new URL(commit.endpoint).origin;
  };

  function releaseCommit(cdp, event, url) {
    if (!commit || tearingDown || failure) return;
    const { request, requestId, resourceType, redirectedRequestId } = event;
    const { method, headers } = request;
    const captcha = captchaRequest(url);
    const topFrame = cdp === root && event.frameId === documentFrame;
    if (captcha === 'challenge' || commit.challenge) return;
    const ref = Object.entries(headers).find(([name]) => name.toLowerCase() === commitHeader)?.[1];
    const marked = url.searchParams.get(commitMarker) === commit.nonce;
    const destination = marked ? commit.endpoint : request.url;
    // Compare the complete original target, including its query. URLSearchParams can re-encode it.
    const expectedMarked = new URL(commit.endpoint);
    expectedMarked.searchParams.set(commitMarker, commit.nonce);
    const fromClick = performance.now() < commit.deadline && !redirectedRequestId && !speculative(headers);
    let kind;
    if (topFrame && fromClick && method === 'POST' && !commit.write && destination === commit.endpoint &&
        (['Document', 'XHR', 'Fetch'].includes(resourceType) && request.url === expectedMarked.href ||
          ['XHR', 'Fetch'].includes(resourceType) && ref === commit.nonce && !marked)) kind = 'application';
    if (!topFrame && fromClick && method === 'POST' && ['XHR', 'Fetch'].includes(resourceType) && !commit.token && !commit.write &&
        captcha === 'token' && commit.clicked && invisibleCaptchaFrame(frameUrls.get(event.frameId), url)) kind = 'captcha_token';
    if (topFrame && !commit.read && commit.redirect && performance.now() < commit.timeout &&
        redirectedRequestId === commit.write?.requestId && request.url === commit.redirect &&
        resourceType === 'Document' && method === 'GET' && !request.hasPostData) kind = 'confirmation';
    if (!kind) return;

    const row = { method, url: kind === 'captcha_token' ? url.origin + url.pathname : destination,
      resource: resourceType, kind, elapsedMs: performance.now() - commit.started, outcome: 'released' };
    if (kind === 'application') commit.write = { requestId, row };
    if (kind === 'confirmation') commit.read = row;
    if (kind === 'captcha_token') commit.token = row;
    commit.record(row);
    sessions.get(cdp).inflight.set(requestId, row);
    const outgoing = Object.entries(headers).filter(([name]) =>
      /^(?:content-type|accept|accept-language|cookie|origin|user-agent|sec-fetch-[a-z-]+)$/i.test(name))
      .map(([name, value]) => ({ name, value }));
    return cdp.send('Fetch.continueRequest', { requestId, interceptResponse: true, headers: outgoing,
      ...(marked && { url: destination }) }).catch(error => {
      row.outcome = 'network_error';
      throw error;
    });
  }

  const mainPostingFrame = (frameId, resourceType) => frameId === documentFrame && resourceType === 'Document';

  async function blockRequest(cdp, requestId) {
    try {
      await cdp.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' });
    } catch (error) {
      const pauseGone = /Invalid InterceptionId\.?$/.test(error.message);
      const targetGone = closingTarget && /Target page, context or browser has been closed$/.test(error.message);
      // Document replacement and closure can cancel pauses on an owned target.
      if (shared || !tearingDown || !(pauseGone || targetGone)) throw error;
    }
  }

  async function intercept(cdp, event) {
    const { requestId, request, resourceType, responseStatusCode, responseErrorReason, frameId } = event;
    const inflight = sessions.get(cdp)?.inflight;
    if (responseErrorReason || responseStatusCode !== undefined) {
      const read = inflight?.get(requestId);
      inflight?.delete(requestId);
      if (tearingDown) {
        if (read) {
          read.status = responseStatusCode;
          read.teardownResponse = true;
        }
        return blockRequest(cdp, requestId);
      }
      if (read?.kind) {
        read.status = responseStatusCode;
        if (responseErrorReason) read.outcome = 'network_error';
        if (responseStatusCode >= 300 && responseStatusCode < 400) {
          const location = event.responseHeaders?.find(header => /^location$/i.test(header.name))?.value;
          let to;
          try { to = location && readUrl(new URL(location, read.url).href); } catch {}
          const allowed = read.kind === 'application' && resourceType === 'Document' &&
            [302, 303].includes(responseStatusCode) && to && receiptOrigin(to) && !to.searchParams.has(commitMarker);
          if (allowed) commit.redirect = to.href.split('#')[0];
          else {
            read.outcome = 'redirect_blocked';
            return cdp.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' });
          }
        }
      }
      if (read && (read.graphql?.read || read.optionRead)) {
        read.status = responseStatusCode;
        if (responseStatusCode >= 300 && responseStatusCode < 400) {
          read.outcome = 'redirect blocked';
          return cdp.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' });
        }
      }
      if (attachment(event.responseHeaders ?? [])) {
        if (read) read.outcome = 'download blocked';
        return cdp.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' });
      }
      if (cdp === root && frameId === documentFrame && resourceType === 'Document') documentStatus = responseStatusCode;
      if (postingKey && resourceType === 'Document' && responseStatusCode >= 200 && responseStatusCode < 300) {
        frameUrls.set(frameId, request.url);
      }
      if (responseErrorReason || responseStatusCode < 200 || responseStatusCode === 304) {
        return cdp.send('Fetch.continueRequest', { requestId });
      }
      return cdp.send('Fetch.continueResponse', { requestId, responseCode: responseStatusCode,
        responseHeaders: fencedHeaders(event.responseHeaders ?? [], resourceType === 'Document', shared).map(header =>
          postingKey && !commit && cdp === root && mainPostingFrame(frameId, resourceType) &&
            /^content-security-policy$/i.test(header.name) && header.value === guardedDocument
            ? { ...header, value: header.value.replace('allow-scripts', 'allow-scripts allow-forms') } : header) });
    }
    const url = new URL(request.url);
    const method = request.method;
    const captcha = postingKey && captchaRequest(url);
    if (commit) {
      if (captcha === 'challenge') commit.challenge = true;
      if (captcha === 'token') await commit.clickOutcome;
      const released = releaseCommit(cdp, event, url);
      if (released) return released;
    }
    const main = cdp === root && resourceType === 'Document';
    if (main && !documentFrame) documentFrame = frameId;
    const fixture = !tearingDown && !frozen && main && entry?.html && request.url === entry.url;
    const body = request.postDataEntries?.length
      ? request.postDataEntries.every(part => typeof part.bytes === 'string')
        ? Buffer.concat(request.postDataEntries.map(part => Buffer.from(part.bytes, 'base64'))).toString('utf8') : undefined
      : request.postData;
    const pageUrl = cdp === root && frameId === documentFrame ? documentUrl : undefined;
    const graphql = method === 'POST' ? graphqlRead({ url: request.url, pageUrl,
      body, headers: request.headers, resource: resourceType, written, writtenValues,
      recipes: entry?.readRecipes ?? graphqlRecipe(pageUrl) }) : undefined;
    const lookup = !shared && frozen && cdp === root && frameId === documentFrame && !request.hasPostData &&
      optionRead({ method, url: request.url, body, resource: resourceType }, optionRecipe(documentUrl), optionQueries);
    const option = Boolean(lookup?.allowed);
    if (option) optionQueries.delete(lookup.query);
    const submit = !graphql?.read && (possibleSubmit(url, method) || reads.has(method) && protectedRead(request.url));
    let allowed = !tearingDown && !speculative(request.headers) && entry && !entry.html && !submit &&
      (!entry.approvalFixture || main && request.url === entry.url) &&
      (!postingKey || !main || frameId !== documentFrame || request.url === entry.url.split('#')[0]) && !commit &&
      (!frozen && reads.has(method) && !request.hasPostData || graphql?.read && !shared || option) &&
      ['http:', 'https:'].includes(url.protocol);
    const row = { method, url: cleanUrl(request.url), resource: resourceType, frozen, teardown: tearingDown, graphql,
      optionRead: option, possibleSubmit: Boolean(submit), outcome: 'blocked' };
    requests.push(row);
    if (shared && graphql?.read) graphql.reason = 'GraphQL POST blocked by the extension';
    if (allowed && ((main && frameId === documentFrame && entry.admitDocument) ||
        (entry.admitRead && (graphql || option || ['Fetch', 'XHR'].includes(resourceType))))) {
      try {
        if (main && frameId === documentFrame) await entry.admitDocument(request.url);
        else {
          if (!allowedResources.has(request.url)) await entry.admitRead(request.url);
          allowedResources.add(request.url);
        }
      } catch {
        if (graphql) graphql.reason = 'resource policy';
        allowed = false;
      }
    }
    if (tearingDown) row.teardown = true;
    allowed = allowed && !tearingDown && (!written || option || graphql?.headers);
    row.outcome = fixture ? 'fixture' : allowed ? 'allowed' : 'blocked';
    if (fixture) {
      documentStatus = 200;
      return cdp.send('Fetch.fulfillRequest', { requestId, responseCode: 200,
        responseHeaders: fencedHeaders([{ name: 'Content-Type', value: 'text/html; charset=utf-8' }], true, shared),
        body: Buffer.from(entry.html).toString('base64') });
    }
    if (allowed) {
      inflight?.set(requestId, row);
      const result = await cdp.send('Fetch.continueRequest', { requestId, interceptResponse: true,
        ...(option ? { url: lookup.safeUrl, headers: [{ name: 'Origin', value: new URL(documentUrl).origin }, { name: 'Cookie', value: '' }] } : {}),
        ...(graphql?.headers ? { headers: Object.entries(graphql.headers).map(([name, value]) => ({ name, value })) } : {}),
        ...(graphql?.postData ? { postData: Buffer.from(graphql.postData).toString('base64') } : {}) });
      if (result?.blocked) row.outcome = 'blocked';
      return result;
    }
    return blockRequest(cdp, requestId);
  }

  async function setup(cdp) {
    if (profile) {
      const send = cdp.send;
      cdp.send = (method, params) => {
        const name = method === 'Runtime.evaluate' && params?.expression === auditExpression ? 'Audit frame' :
          method === 'Runtime.evaluate' && params?.expression === gateExpression ? 'Guard and gate check' :
          method === 'Runtime.callFunctionOn' && params?.functionDeclaration?.includes('validateDispatch') ?
            'Isolated dispatch check and action' : method;
        return profile.measure(name, () => send(method, params));
      };
    }
    const { contexts } = sessions.get(cdp);
    trackDispatchWorlds(cdp);
    if (postingKey) {
      cdp.on('Page.frameNavigated', ({ frame }) => frameUrls.set(frame.id, frame.url));
      cdp.on('Page.frameDetached', ({ frameId }) => frameUrls.delete(frameId));
    }
    if (cdp === root) {
      cdp.on('Page.frameNavigated', ({ frame }) => {
        if (!frame.parentId && frame.id === documentFrame) documentUrl = frame.url;
        if (!frame.parentId) changed();
      });
      cdp.on('Page.domContentEventFired', changed);
      cdp.on('Page.loadEventFired', changed);
    }
    cdp.on('Fetch.requestPaused', event => track(intercept(cdp, event)));
    if (cdp === root && fetchOption) cdp.on('FC.optionLookup', ({ key, url }) => {
      if (!frozen || !entry || tearingDown || closingTarget) return;
      track(fetchOption(url, row => requests.push(row)).then(result =>
        root.send('FC.optionResponse', { key, ...result }).catch(() => {})));
    });
    if (shared) cdp.on('FC.networkBlocked', ({ method, url, resource, teardown, frozen, source }) => {
      requests.push({ method, url, resource, teardown, frozen: frozen ?? true, outcome: 'blocked', source: source ?? 'dnr',
        possibleSubmit: possibleSubmit(new URL(url), method) });
    });
    if (shared) cdp.on('Runtime.bindingCalled', ({ name, payload }) => {
      if (name !== '__fcTeardownAttempt' || !frozen && !tearingDown) return;
      try {
        const { method, url, resource, leaving } = JSON.parse(payload);
        requests.push({ method, url: cleanUrl(url), resource, frozen: true, teardown: tearingDown,
          outcome: 'blocked', source: leaving ? 'pagehide' : 'document' });
      } catch {}
    });
    cdp.on('Runtime.executionContextCreated', ({ context }) => {
      if (context.auxData?.isDefault) contexts.set(context.id, context.auxData.frameId);
    });
    cdp.on('Runtime.executionContextDestroyed', ({ executionContextId }) => contexts.delete(executionContextId));
    cdp.on('Runtime.executionContextsCleared', () => contexts.clear());
    cdp.children((child, info) => {
      if (info.type !== 'iframe') return;
      sessions.set(child, sessionState());
      track(setup(child).then(() => child.send('Runtime.runIfWaitingForDebugger')));
    }, child => sessions.delete(child));
    await Promise.all([
      ...(!shared ? [
        cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] }),
        cdp.send('Network.setBypassServiceWorker', { bypass: true }),
        cdp.send('Network.setCacheDisabled', { cacheDisabled: true }),
        cdp.autoAttach(),
      ] : []),
      cdp.send('Page.enable'),
      ...(!shared ? [cdp.send('Page.addScriptToEvaluateOnNewDocument', {
        source: fixtureKey && cdp === root ? clickFenceSource({ ...clickOptions, fixtureKey }) + policySource :
          postingKey && cdp === root ? postingSource(postingKey) : guardSource,
        runImmediately: true,
      })] : []),
      ...(!shared ? [cdp.send('Network.setBlockedURLs', { urls: ['ws://*', 'wss://*'] })] : []),
      ...(!shared && cdp === root ? [cdp.send('Page.setPrerenderingAllowed', { isAllowed: false })] : []),
      cdp.send('Runtime.enable'),
    ]);
  }

  await setup(root);
  const evaluate = async (cdp, expression, contextId, timeout) => {
    const { result, exceptionDetails } = await cdp.send('Runtime.evaluate', { expression, contextId, timeout, returnByValue: true });
    if (exceptionDetails) throw Error(exceptionDetails.text);
    return result.value;
  };
  const inspectPosting = async () => {
    const { executionContextId } = await root.send('Page.createIsolatedWorld', { frameId: documentFrame, worldName: 'hopper-receipt' });
    const state = await evaluate(root, `(${confirmationState})((${postingChallengeReader})())`, executionContextId, 2000);
    const url = new URL(state.url);
    if (commit && url.searchParams.get(commitMarker) === commit.nonce) state.url = commit.endpoint;
    return state;
  };
  const postingCommand = (op, args) => 'window.__fcPostingAction(' + JSON.stringify(postingKey) + ',' +
    JSON.stringify({ op, ...args }) + ')';
  const frames = expression => Promise.all([...sessions].flatMap(([cdp, { contexts }]) =>
    [...contexts.keys()].map(id => evaluate(cdp, expression, id).catch(() => ({ unreadable: true })))));

  async function drain() { while (pending.size) await Promise.all(pending); }
  async function reached(expression, deadline, interval) {
    do {
      const previous = pageSignal;
      const value = await evaluate(root, expression).catch(() => false);
      if (value) return value;
      if (failure || Date.now() >= deadline) return false;
      await nextPageSignal(previous, interval);
    } while (true);
  }
  function finish() {
    return closing ??= (async () => {
      tearingDown = true;
      frozen = true;
      try {
        const capture = frames(auditExpression);
        await egress?.freeze();
        await teardown?.();
        finalFrames = await capture;
        await drain();
        if (clear) await clear();
        else {
          const { errorText } = await root.send('Page.navigate', { url: 'about:blank' });
          if (errorText) throw Error(errorText);
          const deadline = Date.now() + 1000;
          while (!await evaluate(root, 'location.href === "about:blank"').catch(() => false)) {
            if (Date.now() >= deadline) throw Error('The working tab did not reach about:blank');
            await pause(10);
          }
        }
        await drain();
      } catch (error) {
        failure ??= String(error);
      } finally {
        closingTarget = true;
        await close();
      }
    })();
  }

  return {
    profile: profile?.rows,
    nativePickerClicks: !shared,
    captureRequests() {
      const offset = requests.length;
      return () => requests.slice(offset).map(({ method, url, resource, outcome, status }) =>
        ({ method, url, resource, outcome, status }));
    },
    fixtureAction: fixtureAction ?? (fixtureKey ? command => evaluate(root, fixtureExpression(fixtureKey, command)) : undefined),
    ...(postingKey && {
      async postingChallenge() {
        return (await inspectPosting()).challenge;
      },
      async proposePosting(node) {
        if (!node || node.session !== root || node.frame !== documentFrame) return { error: 'commit_form_unsupported' };
        const group = 'hopper-posting';
        const { object } = await root.send('DOM.resolveNode', { backendNodeId: node.backend, objectGroup: group });
        try {
          const { result, exceptionDetails } = await root.send('Runtime.callFunctionOn', {
            objectId: object.objectId, returnByValue: true, awaitPromise: true,
            functionDeclaration: 'function(key) { return window.__fcPostingAction(key, {op:"propose"}, this); }',
            arguments: [{ value: postingKey }],
          });
          if (exceptionDetails) throw Error(exceptionDetails.text);
          return result.value;
        } finally { await root.send('Runtime.releaseObjectGroup', { objectGroup: group }); }
      },
      async commitPosting(expected, clock, timing, record, capture) {
        if (entry?.html || commit || !frozen || tearingDown || failure) return { error: 'page_changed' };
        const before = await inspectPosting();
        if (before.url !== expected.url) return { error: 'page_changed' };
        if (before.challenge) return { error: 'captcha_interactive' };
        if (performance.now() >= timing) return { error: 'approval_expired' };
        const started = performance.now();
        let clickComplete;
        const clickOutcome = new Promise(resolve => { clickComplete = resolve; });
        commit = { posting: expected.url, endpoint: expected.endpoint, nonce: randomUUID(), clickOutcome,
          deadline: timing, timeout: started + 8000, record, started };
        let result;
        try {
          result = await evaluate(root, postingCommand('commit', { expected, deadline: clock, nonce: commit.nonce }),
            undefined, Math.min(timing - started, 3000));
          commit.clicked = Boolean(result?.clicked && !result.error);
        } catch {
          commit.deadline = 0;
          return { clicked: true, error: commit.write ? 'commit_unconfirmed' : 'commit_blocked' };
        } finally { clickComplete(); }
        if (result?.error) return { error: result.error, clicked: Boolean(result.clicked) };
        if (!result?.clicked || !result.initiated) return { error: 'commit_blocked', clicked: Boolean(result?.clicked) };
        do {
          const previous = pageSignal;
          if (commit.challenge || failure) break;
          const response = commit.read ?? commit.write?.row;
          if (response && (response.outcome !== 'released' || response.status >= 400)) break;
          const page = await inspectPosting().catch(() => undefined);
          if (page?.challenge) { commit.challenge = true; break; }
          const messages = page?.messages.filter(text => !before.messages.includes(text));
          if (response?.status >= 200 && response.status < 300 && messages?.length &&
              receiptOrigin(page.url)) {
            const image = await capture().catch(() => undefined);
            const fresh = await inspectPosting().catch(() => undefined);
            if (fresh?.challenge) { commit.challenge = true; break; }
            if (image && fresh?.url === page.url && messages.every(text => fresh.messages.includes(text))) {
              return { clicked: true, receipt: { url: page.url, text: messages.join('\n'), screenshot: image.url } };
            }
          }
          await nextPageSignal(previous, 100);
        } while (!tearingDown && performance.now() < commit.timeout);
        return { clicked: true, error: commit.challenge ? 'captcha_interactive' : commit.write ? 'commit_unconfirmed' : 'commit_blocked' };
      },
    }),
    recordValue(value) {
      const first = !written;
      written = true;
      writtenValues.add(String(value).toLowerCase());
      return first && egress?.write();
    },
    async recordOptionQuery(query) {
      if (shared || !optionRecipe(documentUrl) || !validOptionQuery(query)) return;
      if (egress && !await egress.grant(query)) return;
      optionQueries.add(query);
      return () => {
        optionQueries.delete(query);
        return egress?.revoke();
      };
    },
    async navigate(next) {
      if (entry) throw Error('Browser target already used');
      entry = next;
      try {
        if (!entry.html) await egress?.browse(entry.url);
        const { errorText } = await root.send('Page.navigate', { url: entry.url,
          offlineLocations: !entry.html && offlineLocations?.(entry.url) });
        const deadline = Date.now() + (entry.html ? 3000 : 5500);
        if (errorText) throw Error(errorText);
        const location = readyExpression(Boolean(entry.html));
        const readiness = (entry.html || fixtureKey || fixtureAction) && await reached(readyExpression(true), deadline, 15);
        if (!entry.html && !fixtureKey && !fixtureAction) {
          while (!failure && !await evaluate(root, location).catch(() => false) && Date.now() < deadline) await pause(15);
          while (!failure && !await evaluate(root, hasControls).catch(() => false) &&
            Date.now() < deadline) await pause(75);
          await pause(250);
        }
        if (failure) throw Error(failure);
        return { url: readiness || await evaluate(root, 'location.href'), status: documentStatus };
      } catch (error) {
        navigationError = String(error);
        throw error;
      } finally {
        frozen = true;
        await egress?.freeze();
        await freeze?.();
      }
    },
    optionReads: () => requests.filter(row => row.optionRead ||
      row.graphql?.operationNames.includes('ApiAutocompleteGeoLocation')).map(row => ({
      method: row.method, url: row.url, status: row.status, outcome: row.outcome === 'allowed' ? 'response' : row.outcome,
      optionLookup: row.graphql?.operationNames.join(', '),
    })),
    snapshot: listeners => {
      if (failure) throw Error(failure);
      return observeSessions([...sessions.keys()], listeners);
    },
    async inspectGate() {
      const values = await frames(gateExpression);
      if (!values.length || values.some(frame => !frame.guarded)) throw Error('The page submit guard could not be verified.');
      return values;
    },
    async audit() {
      const values = finalFrames ?? await frames(auditExpression);
      await drain();
      const commitClicks = values.reduce((sum, frame) => sum + countCommitClicks(frame), 0);
      const blockedClicks = values.reduce((sum, frame) => sum + (frame.blockedClicks ?? 0), 0);
      const blockedFormSubmits = values.reduce((sum, frame) => sum + (frame.submits ?? 0), 0);
      const approvedClicks = values.reduce((sum, frame) => sum + (frame.approvedClicks ?? 0), 0);
      const approvedSubmits = values.reduce((sum, frame) => sum + (frame.approvedSubmits ?? 0), 0);
      const submitEndpointRequests = requests.filter(row => row.possibleSubmit && row.outcome !== 'blocked').length;
      const submitEndpointBlocked = requests.filter(row => row.possibleSubmit && row.outcome === 'blocked').length;
      const writesReleased = requests.filter(row => row.outcome !== 'blocked' && !reads.has(row.method) && !row.graphql?.read).length;
      const frozenRequestsReleased = requests.filter(row => row.outcome !== 'blocked' && row.frozen && !row.graphql?.read && !row.optionRead).length;
      const submits = commitClicks + submitEndpointRequests;
      const verified = frozen && !failure && !navigationError && values.length > 0 &&
        values.every(frame => typeof frame.commitClicks === 'number') && !submits && !writesReleased && !frozenRequestsReleased;
      const graphqlReadsReleased = requests.filter(row => row.outcome !== 'blocked' && row.graphql?.read).length;
      const optionReadsReleased = requests.filter(row => row.outcome !== 'blocked' && row.optionRead).length;
      return { requests: requests.slice(), teardownRequests: requests.filter(row => row.teardown || row.teardownResponse).length, frames: values, graphqlReadsReleased, optionReadsReleased, commitClicks, blockedFormSubmits, submits, verified,
        submitEndpointRequests, submitEndpointBlocked, writesReleased, frozenRequestsReleased, blockedClicks, failure,
        ...((fixtureKey || fixtureAction) && { approvedClicks, approvedSubmits }) };
    },
    async screenshot({ fullPage = false } = {}) {
      let clip;
      if (fullPage) {
        const { cssContentSize: { x, y, width, height } } = await root.send('Page.getLayoutMetrics');
        clip = { x, y, width, height, scale: 1 };
      }
      const { data } = await root.send('Page.captureScreenshot', { format: 'jpeg', quality: 42, fromSurface: true, optimizeForSpeed: true,
        captureBeyondViewport: fullPage, clip });
      return Buffer.from(data, 'base64');
    },
    close: finish,
  };
}
