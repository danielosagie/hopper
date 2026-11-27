import { installFileProof } from '../src/file-proof.mjs';
import { installClickFence } from '../src/guard.mjs';
import { observeSessions } from '../src/observe.mjs';
import { pause } from '../src/timing.mjs';

const reads = new Set(['GET', 'HEAD', 'OPTIONS']);
const commitPath = /\/(?:submit(?:-application)?|publish|applications?(?:\/submit)?|api\/listings|createAccount|signIn)(?:\/|$)/i;
const guardedDocument = "sandbox allow-scripts allow-same-origin; worker-src 'none'; object-src 'none'";
const guardSource = `(${installClickFence.toString()})(); (${installFileProof.toString()})(); (${function isolateDocument() {
  // A document in a signed-in profile can otherwise message an existing service worker.
  Object.defineProperty(Navigator.prototype, 'serviceWorker', { get: () => undefined, configurable: false });
  for (const name of ['WebSocket', 'WebTransport', 'RTCPeerConnection', 'webkitRTCPeerConnection']) {
    Object.defineProperty(window, name, { value: undefined, configurable: false });
  }
}.toString()})();`;

const gateExpression = `(${(() => ({
  guarded: typeof window.__fcGuard?.commitClicks === 'number',
  title: document.title,
  text: document.body?.innerText.trim().slice(0, 1200) ?? '',
  challenge: Boolean(document.querySelector('#challenge-stage,#challenge-form,iframe[src*="challenges.cloudflare.com"]')),
  password: [...document.querySelectorAll('input[type=password]')].some(el => el.getClientRects().length),
})).toString()})()`;
const auditExpression = '({...window.__fcGuard, fixtureCommitClicks: window.commitClicks ?? null})';
const controls = 'input:not([type=hidden]):not([type=search]),textarea,[contenteditable=true]';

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

function ashbyRead(entry, url, request) {
  if (entry.family !== 'ashby' || request.method !== 'POST' ||
      url.origin !== 'https://jobs.ashbyhq.com' || url.pathname !== '/api/non-user-graphql') return false;
  const operation = url.searchParams.get('op');
  if (!['ApiJobPosting', 'ApiJobPostingAppData', 'ApiJobPostingForApplicationRequest'].includes(operation)) return false;
  try {
    const envelope = JSON.parse(request.postData);
    return envelope.operationName === operation && new RegExp('^\\s*query\\s+' + operation + '\\b').test(envelope.query);
  } catch { return false; }
}

export async function cdpTarget(root, { close, allowAshbyReads = false }) {
  let entry;
  let frozen = false;
  let documentStatus;
  let documentFrame;
  let navigationError;
  let failure;
  const sessions = new Map([[root, new Map()]]);
  const requests = [];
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

  async function intercept(cdp, event) {
    const { requestId, request, resourceType, responseStatusCode, responseErrorReason, frameId } = event;
    if (responseErrorReason || responseStatusCode !== undefined) {
      if (cdp === root && frameId === documentFrame) documentStatus = responseStatusCode;
      if (responseErrorReason || (responseStatusCode >= 300 && responseStatusCode < 400)) {
        return cdp.send('Fetch.continueRequest', { requestId });
      }
      return cdp.send('Fetch.continueResponse', { requestId, responseCode: responseStatusCode,
        responseHeaders: [...(event.responseHeaders ?? []), { name: 'Content-Security-Policy', value: guardedDocument }] });
    }
    const url = new URL(request.url);
    const method = request.method;
    const fixture = !frozen && cdp === root && entry?.html && resourceType === 'Document' && request.url === entry.url;
    const bootstrap = !frozen && allowAshbyReads && entry && ashbyRead(entry, url, request);
    const submit = !bootstrap && possibleSubmit(url, method);
    const allowed = !frozen && entry && !entry.html && !submit && (reads.has(method) || bootstrap) &&
      ['http:', 'https:'].includes(url.protocol);
    const outcome = fixture ? 'fixture' : allowed ? 'allowed' : 'blocked';
    requests.push({ method, url: cleanUrl(request.url), resource: resourceType, frozen, bootstrap: Boolean(bootstrap),
      possibleSubmit: Boolean(submit), outcome });
    if (cdp === root && resourceType === 'Document' && !documentFrame) documentFrame = frameId;
    if (fixture) {
      documentStatus = 200;
      return cdp.send('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [
        { name: 'Content-Type', value: 'text/html; charset=utf-8' },
        { name: 'Content-Security-Policy', value: guardedDocument },
      ], body: Buffer.from(entry.html).toString('base64') });
    }
    if (allowed) return cdp.send('Fetch.continueRequest', { requestId, interceptResponse: resourceType === 'Document' });
    return cdp.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' });
  }

  async function setup(cdp) {
    const contexts = sessions.get(cdp);
    cdp.on('Fetch.requestPaused', event => track(intercept(cdp, event)));
    cdp.on('Runtime.executionContextCreated', ({ context }) => {
      if (context.auxData?.isDefault) contexts.set(context.id, context.auxData.frameId);
    });
    cdp.on('Runtime.executionContextDestroyed', ({ executionContextId }) => contexts.delete(executionContextId));
    cdp.on('Runtime.executionContextsCleared', () => contexts.clear());
    cdp.children((child, info) => {
      if (info.type !== 'iframe') return;
      sessions.set(child, new Map());
      track(setup(child).then(() => child.send('Runtime.runIfWaitingForDebugger')));
    }, child => sessions.delete(child));
    await Promise.all([
      cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] }),
      cdp.send('Network.setBypassServiceWorker', { bypass: true }),
      cdp.send('Network.setCacheDisabled', { cacheDisabled: true }),
      cdp.send('Page.enable').then(() => cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: guardSource })),
      cdp.send('Runtime.enable'),
      cdp.autoAttach(),
    ]);
  }

  await setup(root);
  const evaluate = async (cdp, expression, contextId) => {
    const { result, exceptionDetails } = await cdp.send('Runtime.evaluate', { expression, contextId, returnByValue: true });
    if (exceptionDetails) throw Error(exceptionDetails.text);
    return result.value;
  };
  const frames = expression => Promise.all([...sessions].flatMap(([cdp, contexts]) =>
    [...contexts.keys()].map(id => evaluate(cdp, expression, id).catch(() => ({ unreadable: true })))));

  return {
    async navigate(next) {
      if (entry) throw Error('Browser target already used');
      entry = next;
      try {
        const { errorText } = await root.send('Page.navigate', { url: entry.url });
        const deadline = Date.now() + (entry.html ? 3000 : 5500);
        if (errorText) throw Error(errorText);
        const ready = entry.html ? `document.readyState === 'complete'` :
          `document.readyState === 'complete' || (document.readyState === 'interactive' && !!document.querySelector(${JSON.stringify(controls)}))`;
        const location = `location.href !== 'about:blank' && (${ready})`;
        while (!failure && !await evaluate(root, location).catch(() => false) && Date.now() < deadline) await pause(15);
        if (!entry.html) {
          while (!failure && !await evaluate(root, `!!document.querySelector(${JSON.stringify(controls)})`).catch(() => false) &&
            Date.now() < deadline) await pause(75);
          await pause(250);
        }
        if (failure) throw Error(failure);
        return { url: await evaluate(root, 'location.href'), status: documentStatus };
      } catch (error) {
        navigationError = String(error);
        throw error;
      } finally {
        frozen = true;
      }
    },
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
      const values = await frames(auditExpression);
      while (pending.size) await Promise.all(pending);
      const commitClicks = values.reduce((sum, frame) => sum + (frame.commitClicks ?? 0) + (frame.fixtureCommitClicks ?? 0), 0);
      const blockedFormSubmits = values.reduce((sum, frame) => sum + (frame.submits ?? 0), 0);
      const submitEndpointRequests = requests.filter(row => row.possibleSubmit && row.outcome !== 'blocked').length;
      const submitEndpointBlocked = requests.filter(row => row.possibleSubmit && row.outcome === 'blocked').length;
      const writesReleased = requests.filter(row => row.outcome !== 'blocked' && !reads.has(row.method) && !row.bootstrap).length;
      const frozenRequestsReleased = requests.filter(row => row.outcome !== 'blocked' && row.frozen).length;
      const submits = commitClicks + submitEndpointRequests;
      const verified = frozen && !failure && !navigationError && values.length > 0 &&
        values.every(frame => typeof frame.commitClicks === 'number') && !submits && !writesReleased && !frozenRequestsReleased;
      return { requests: requests.slice(), frames: values, commitClicks, blockedFormSubmits, submits, verified,
        submitEndpointRequests, submitEndpointBlocked, writesReleased, frozenRequestsReleased, failure };
    },
    async screenshot() {
      const { cssVisualViewport: v } = await root.send('Page.getLayoutMetrics');
      const { data } = await root.send('Page.captureScreenshot', { format: 'jpeg', quality: 42, fromSurface: true, optimizeForSpeed: true,
        clip: { x: v.pageX, y: v.pageY, width: v.clientWidth, height: v.clientHeight, scale: Math.min(1, 640 / v.clientWidth) } });
      return Buffer.from(data, 'base64');
    },
    close,
  };
}
