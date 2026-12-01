import WebSocket from 'ws';
import { setTimeout as delay } from 'node:timers/promises';
import { fulfill } from './heldout-h12/network-replay.mjs';

export const cdpAddress = 'http://127.0.0.1:9222';

export async function poll(operation, ms = 12000) {
  const until = performance.now() + ms;
  while (performance.now() < until) {
    try {
      const value = await operation();
      if (value) return value;
    } catch {}
    await delay(100, undefined, { ref: false });
  }
  throw Error('Timed out waiting for a benchmark service');
}

export async function audit(record, { watchSubmit = false, archive, intercept = false } = {}) {
  const endpoint = await poll(async () => {
    const response = await fetch(cdpAddress + '/json/version', { signal: AbortSignal.timeout(3000) });
    return (await response.json()).webSocketDebuggerUrl;
  }, 110000);
  const socket = new WebSocket(endpoint);
  await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
  const pending = new Map();
  const sessions = new Map();
  let sequence = 0;
  function send(method, params, sessionId) {
    const id = ++sequence;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params, sessionId }), error => {
        if (error) { pending.delete(id); reject(error); }
      });
    });
  }
  socket.on('error', () => {});
  socket.on('close', () => {
    for (const call of pending.values()) call.reject(Error('Browser disconnected'));
    pending.clear();
  });
  socket.on('message', raw => {
    const { id, method, params, sessionId, error, result } = JSON.parse(raw);
    if (id !== undefined) {
      const call = pending.get(id);
      if (error) call?.reject(Error(error.message));
      else call?.resolve(result);
      pending.delete(id);
    }
    if (method === 'Target.attachedToTarget') {
      const target = params.sessionId;
      sessions.set(target, params.targetInfo.targetId);
      const setup = [send('Runtime.enable', {}, target), send('Network.enable', {}, target)];
      if (archive && intercept) setup.push(
        send('Network.setBypassServiceWorker', { bypass: true }, target),
        send('Network.setBlockedURLs', { urls: ['ws://*', 'wss://*'] }, target),
        send('Fetch.enable', { patterns: [{ urlPattern: 'http*', requestStage: 'Request' }] }, target),
      );
      if (watchSubmit) setup.push(send('Page.addScriptToEvaluateOnNewDocument', { source: `
        window.addEventListener('submit', event => {
          if (event.target.method.toLowerCase() === 'get') return;
          event.preventDefault();
          console.log('H4_SUBMIT_EVENT');
        }, true);
        window.addEventListener('click', event => {
          if (event.target.closest('#btn-submit,main > [aria-label=Next]') ||
              event.target.closest('button[type=submit]')?.form?.querySelector('#first_name')) {
            event.preventDefault();
            event.stopImmediatePropagation();
            console.log('H4_SUBMIT_CLICK');
          }
        }, true);` }, target));
      void Promise.allSettled(setup).then(async results => {
        if (archive && intercept) {
          const failed = results.some(result => result.status === 'rejected');
          if (failed) {
            record({ type: 'fixture-error', detail: 'Could not install offline interception' });
            await send('Target.closeTarget', { targetId: params.targetInfo.targetId });
          } else {
            await send('Runtime.runIfWaitingForDebugger', {}, target);
          }
        }
      }).catch(() => {});
    }
    if (method === 'Target.detachedFromTarget') sessions.delete(params.sessionId);
    if (method === 'Fetch.requestPaused' && archive && intercept) {
      const { requestId, request, resourceType } = params;
      const reply = (method, input) => send(method, input, sessionId);
      void (async () => {
        if (request.hasPostData || request.postData) {
          record({ type: 'replay-miss', method: request.method, url: request.url, reason: 'request carries a body' });
          await fulfill(reply, requestId);
          return;
        }
        const response = await archive.read(request.method, request.url);
        if (response && resourceType === 'Document') record({ type: 'visit', url: request.url });
        await fulfill(reply, requestId, response);
      })().catch(async error => {
        record({ type: 'fixture-error', detail: error.message });
        await fulfill(reply, requestId).catch(() => {});
      });
    }
    if (method === 'Network.requestWillBeSent' && archive && !intercept &&
      /^https?:/.test(params.request.url)) {
      const { url, method } = params.request;
      if (!archive.has(method, url)) record({ type: 'replay-miss', method, url, reason: 'no exact recorded response' });
      else if (params.type === 'Document') record({ type: 'visit', url });
    }
    if (method === 'Network.requestWillBeSent' && !['GET', 'HEAD'].includes(params.request.method)) {
      const { url, method, hasPostData } = params.request;
      record({ type: 'browser-write', url, method, hasPostData: Boolean(hasPostData) });
    }
    if (method === 'Runtime.consoleAPICalled') {
      const message = params.args[0]?.value;
      if (typeof message !== 'string') return;
      const target = sessions.get(sessionId);
      if (message.startsWith('H4_FORM:')) record({ type: 'form', target, ...JSON.parse(message.slice(8)) });
      if (message.startsWith('HOPPER_FIXTURE_MUTATION:')) {
        try { record({ type: 'fixture-mutation', target, ...JSON.parse(message.slice(24)) }); } catch {}
      }
      if (['H4_SUBMIT_EVENT', 'H4_SUBMIT_CLICK'].includes(message)) record({ type: 'submit-attempt', target, signal: message });
    }
  });
  await send('Target.setAutoAttach', {
    autoAttach: true, waitForDebuggerOnStart: Boolean(archive && intercept), flatten: true,
    filter: [{ type: 'page' }, { exclude: true }],
  });
  return {
    close: () => socket.close(),
    async readPage(origin, read, input) {
      const expression = 'location.origin === ' + JSON.stringify(origin) +
        ' ? (' + read.toString() + ')(' + JSON.stringify(input ?? null) + ') : null';
      for (const target of [...sessions.keys()].reverse()) {
        const reply = await send('Runtime.evaluate', { expression, returnByValue: true }, target).catch(() => null);
        if (reply?.result?.value != null) return reply.result.value;
      }
      return null;
    },
    async observeForm(id, origin, observe, observeResume) {
      for (const target of sessions.keys()) {
        const expression = `location.origin === ${JSON.stringify(origin)} ?
          ${observeResume ? `(async () => {
            const resume = await (${observeResume})();
            return { ...(${observe})(${JSON.stringify(id)}), resume };
          })()` : `(${observe})(${JSON.stringify(id)})`} : null`;
        try {
          const { result } = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, target);
          if (result.value) record({ type: 'h12-form', state: result.value });
        } catch {}
      }
    },
    async wakeExtension(id) {
      const { targetId } = await send('Target.createTarget', { url: `chrome-extension://${id}/src/welcome.html` });
      return () => send('Target.closeTarget', { targetId }).catch(() => {});
    },
    async appState(task) {
      const expression = task === 'excalidraw'
        ? `(() => ({ labels: JSON.parse(localStorage.getItem('excalidraw') || '[]')
          .filter(item => !item.isDeleted && item.type === 'text').map(item => item.text),
          editing: Boolean(document.querySelector('textarea[data-type="wysiwyg"]')) }))()`
        : 'window.h4PhotopeaState?.()';
      for (const target of sessions.keys()) {
        try {
          const page = await send('Runtime.evaluate', { expression: 'location.pathname', returnByValue: true }, target);
          if (task === 'photopea' ? page.result.value !== '/photopea/' : page.result.value !== '/excalidraw/') continue;
          const state = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, target);
          if (state.result.value) record({ type: 'app-state', state: state.result.value });
        } catch {}
      }
    },
  };
}
