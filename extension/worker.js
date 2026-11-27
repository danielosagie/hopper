import { attachment, channelSource, fencedHeaders, optionRead, protectedRead, speculative } from './browser-policy.js';
import { frameCodec, nonce, protocol, reconnectDelay, sign, validNonce, verify } from './pairing.js';

const ruleIds = [1];
const cdpMethods = new Set([
  'DOM.resolveNode', 'DOM.setFileInputFiles', 'DOMDebugger.getEventListeners', 'DOMSnapshot.captureSnapshot',
  'Input.dispatchKeyEvent', 'Page.addScriptToEvaluateOnNewDocument', 'Page.captureScreenshot', 'Page.createIsolatedWorld',
  'Page.enable', 'Page.getLayoutMetrics', 'Runtime.callFunctionOn', 'Runtime.enable', 'Runtime.evaluate',
  'Runtime.releaseObject', 'Runtime.releaseObjectGroup', 'Runtime.runIfWaitingForDebugger',
]);
const handshakeMs = 3000;
const retryKey = 'pairingRetry';
const reads = /^(?:GET|HEAD|OPTIONS)$/;
const ownershipKey = 'ownedTab';
let working;
let socket;
let retry;
let pairing;
let commands = Promise.resolve();

function queue(operation) {
  const next = commands.then(operation);
  commands = next.catch(() => {});
  return next;
}

function remove(id) {
  return chrome.tabs.remove(id).catch(async error => {
    if (await chrome.tabs.get(id).catch(() => null)) throw error;
  });
}

async function closeTab(tab = working) {
  if (!tab) return;
  await (tab.removing ??= remove(tab.id));
  if (working === tab) working = undefined;
  await Promise.all([
    chrome.storage.local.remove(ownershipKey),
    chrome.storage.session.remove('workingTab'),
    chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: ruleIds }),
  ]);
}

const restored = (async () => {
  const { ownedTab } = await chrome.storage.local.get(ownershipKey);
  const { workingTab } = await chrome.storage.session.get('workingTab');
  const ids = new Set();
  if (Number.isInteger(workingTab)) ids.add(workingTab);
  if (ownedTab && validNonce(ownedTab.marker)) {
    const title = 'Form Compiler ' + ownedTab.marker;
    for (const group of await chrome.tabGroups.query({ title })) {
      for (const tab of await chrome.tabs.query({ groupId: group.id })) {
        if (tab.id === ownedTab.id || !ids.size) ids.add(tab.id);
      }
    }
    const tab = Number.isInteger(ownedTab.id) ? await chrome.tabs.get(ownedTab.id).catch(() => null) : null;
    if (tab?.windowId === ownedTab.windowId &&
        (tab.groupId === ownedTab.groupId || ownedTab.groupId === undefined && tab.url === 'about:blank')) ids.add(tab.id);
  }
  await Promise.all([...ids].map(remove));
  await chrome.storage.local.remove(ownershipKey);
  await chrome.storage.session.remove('workingTab');
  await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: ruleIds });
})();

const debuggerCommand = (target, method, params) => chrome.debugger.sendCommand(target, method, params);
const attachParams = { autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: [{ type: 'iframe' }, { exclude: true }] };
const targetKey = source => source.sessionId ?? '';

async function fence(target) {
  await Promise.all([
    debuggerCommand(target, 'Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] }),
    debuggerCommand(target, 'Network.setBypassServiceWorker', { bypass: true }),
    debuggerCommand(target, 'Network.setCacheDisabled', { cacheDisabled: true }),
    ...(!target.sessionId ? [debuggerCommand(target, 'Page.setPrerenderingAllowed', { isAllowed: false })] : []),
    debuggerCommand(target, 'Runtime.addBinding', { name: '__fcTeardownAttempt' }).then(() =>
      debuggerCommand(target, 'Page.addScriptToEvaluateOnNewDocument', { source: channelSource(true), runImmediately: true })),
    debuggerCommand(target, 'Target.setAutoAttach', attachParams),
  ]);
}

async function openTab() {
  if (working) throw Error('A working tab is already open.');
  const marker = nonce();
  await chrome.storage.local.set({ [ownershipKey]: { marker } });
  const tab = await chrome.tabs.create({ url: 'about:blank', active: false });
  working = { id: tab.id, paused: new Map(), frozen: false, targets: new Set(['']) };
  try {
    await Promise.all([
      chrome.storage.local.set({ [ownershipKey]: { id: tab.id, windowId: tab.windowId, marker } }),
      chrome.storage.session.set({ workingTab: tab.id }),
    ]);
    const target = { tabId: tab.id };
    const installed = await Promise.allSettled([
      (async () => {
        const groupId = await chrome.tabs.group({ tabIds: [tab.id] });
        await chrome.tabGroups.update(groupId, { title: 'Form Compiler ' + marker });
        await chrome.storage.local.set({ [ownershipKey]: { id: tab.id, windowId: tab.windowId, groupId, marker } });
      })(),
      chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: ruleIds, addRules: [
        { id: 1, action: { type: 'block' }, condition: {
          tabIds: [tab.id], resourceTypes: ['websocket', 'webtransport', 'csp_report'],
        } },
      ] }),
      chrome.debugger.attach(target, '1.3').then(() => fence(target)),
    ]);
    const failure = installed.find(result => result.status === 'rejected');
    if (failure) throw failure.reason;
  } catch (error) {
    await closeTab();
    throw error;
  }
}

async function requestCommand(tab, target, method, params) {
  const { requestId } = params;
  const key = targetKey(target) + ':' + requestId;
  const event = tab.paused.get(key);
  if (!event) throw Error('Request is not paused by the tab fence.');
  const { request, resourceType, responseStatusCode, responseErrorReason } = event;
  const response = responseStatusCode !== undefined || responseErrorReason;
  const send = (name, values) => debuggerCommand(target, name, { requestId, ...values });
  const fail = () => send('Fetch.failRequest', { errorReason: 'BlockedByClient' });
  const option = ['lever', 'greenhouse'].some(family => optionRead({
    method: request.method, url: request.url, body: request.postData, resource: resourceType,
  }, family));
  tab.paused.delete(key);
  if (method === 'Fetch.failRequest') return fail();
  if (tab.teardown || !reads.test(request.method) || request.hasPostData || protectedRead(request.url) ||
      speculative(request.headers) || tab.frozen && !option) {
    await fail();
    return { blocked: true };
  }
  if (method === 'Fetch.fulfillRequest' && !response && !target.sessionId &&
      resourceType === 'Document' && request.url === tab.entry) {
    return send(method, { responseCode: 200, body: params.body, responseHeaders: fencedHeaders([
      { name: 'Content-Type', value: 'text/html; charset=utf-8' },
    ], true, true) });
  }
  if (response && responseStatusCode >= 200 && responseStatusCode !== 304) {
    if (attachment(event.responseHeaders ?? [])) {
      await fail();
      return { blocked: true };
    }
    return send('Fetch.continueResponse', { responseCode: responseStatusCode,
      responseHeaders: fencedHeaders(event.responseHeaders ?? [], resourceType === 'Document', true) });
  }
  return send('Fetch.continueRequest', response ? {} : { interceptResponse: true });
}

async function command(tab, method, params = {}, sessionId, fixtureRoot) {
  const target = sessionId ? { tabId: tab.id, sessionId } : { tabId: tab.id };
  if (!tab.targets.has(targetKey(target))) throw Error('Unknown debugger target.');
  if (['Fetch.enable', 'Network.setBypassServiceWorker', 'Network.setCacheDisabled', 'Target.setAutoAttach'].includes(method)) {
    // The worker owns these settings and has already installed them.
    return {};
  }
  if (['Fetch.continueRequest', 'Fetch.continueResponse', 'Fetch.failRequest', 'Fetch.fulfillRequest'].includes(method)) {
    return requestCommand(tab, target, method, params);
  }
  if (method === 'Page.navigate') {
    const url = new URL(params.url);
    if (sessionId || (tab.teardown ? url.href !== 'about:blank' : tab.entry || protectedRead(url.href))) {
      throw Error('Navigation refused by the tab fence.');
    }
    if (tab.teardown) {
      await debuggerCommand(target, 'Runtime.evaluate', { expression: "location.replace('about:blank')" });
      return {};
    }
    tab.entry = url.href.split('#')[0];
    return debuggerCommand(target, method, { url: url.href });
  }
  if (!cdpMethods.has(method)) throw Error('Unsupported debugger command.');
  if (method === 'DOM.setFileInputFiles' && (!Array.isArray(params.files) || params.files.length > 1 ||
      params.files.some(path => !['anorha-test.pdf', 'anorha-test.png'].some(name => path === fixtureRoot + '/' + name)))) {
    throw Error('Select a synthetic fixture.');
  }
  return debuggerCommand(target, method, params);
}

function reconnect(settings, attempt) {
  const delay = reconnectDelay(attempt);
  const at = delay === undefined ? null : Date.now() + delay;
  chrome.storage.session.set({ [retryKey]: { port: settings.port, attempt: attempt + 1, at } }).catch(() => {});
  if (at !== null) retry = setTimeout(() => connect(settings, attempt + 1).catch(() => {}), delay);
}

function connect(settings, attempt = 0) {
  if (!settings || !Number.isInteger(settings.port) || settings.port < 1 || settings.port > 65535 ||
      !validNonce(settings.token)) throw Error('Enter the service port and the pairing token.');
  const previous = socket;
  pairing = settings;
  clearTimeout(retry);
  if (previous && previous.readyState < WebSocket.CLOSING) previous.close();
  const peer = new WebSocket(`ws://127.0.0.1:${settings.port}/v1/extension`, protocol);
  socket = peer;
  const write = frame => { if (peer.readyState === WebSocket.OPEN) peer.send(frame); };
  const clear = message => write(JSON.stringify(message));
  const disconnect = () => peer.close();
  let codec;
  const send = message => codec.send(message, write, disconnect);
  let ready = false;
  let heartbeat;
  let fixtureRoot;
  let state = 'challenge';
  const client = nonce();
  const handshake = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => peer.close(), handshakeMs);
    peer.addEventListener('open', () => clear({ method: 'hello', client }), { once: true });
    peer.addEventListener('close', () => {
      clearTimeout(timeout);
      reject(Error('Could not authenticate the Form Compiler service.'));
    }, { once: true });
    peer.addEventListener('message', async event => {
      if (socket !== peer) return;
      if (state === 'verified') {
        codec.receive(event.data, message => {
          if (ready) return void handle(message);
          if (message.method !== 'ready') throw Error('Invalid pairing confirmation.');
          clearTimeout(timeout);
          ready = true;
          chrome.storage.session.remove(retryKey).catch(() => {});
          heartbeat = setInterval(() => send({ method: 'ping' }), 15000);
          resolve();
        }, disconnect);
        return;
      }
      try {
        const message = JSON.parse(event.data);
        if (state === 'challenge' && message.method === 'challenge' && validNonce(message.service) &&
            typeof message.fixtureRoot === 'string' && message.fixtureRoot.startsWith('/') && !message.fixtureRoot.endsWith('/') &&
            !message.fixtureRoot.split('/').some(part => part === '..' || part === '.')) {
          state = 'verifying';
          fixtureRoot = message.fixtureRoot;
          const args = [client, message.service, fixtureRoot];
          if (!await verify(settings.token, message.proof, 'service', ...args)) throw Error('Incorrect service proof.');
          const proof = await sign(settings.token, 'extension', ...args);
          state = 'verified';
          codec = frameCodec(settings.token, ...args, 'extension');
          clear({ method: 'authenticate', proof });
        } else throw Error('Invalid pairing exchange.');
      } catch { peer.close(); }
    });
  });
  peer.addEventListener('close', () => {
    clearInterval(heartbeat);
    if (socket !== peer) return;
    socket = undefined;
    queue(closeTab).catch(() => {});
    reconnect(settings, ready ? 0 : attempt);
  });
  async function handle({ id: commandId, op, method, params, sessionId }) {
    if (socket !== peer || !ready) return;
    let id;
    try {
      id = commandId;
      if (method === 'pong' || id === undefined) return;
      let result;
      if (op === 'open') await queue(async () => {
        if (socket !== peer) throw Error('Extension disconnected');
        await openTab();
      });
      else if (op === 'close') await queue(closeTab);
      else if (!working) throw Error('Open a working tab first.');
      else if (op === 'freeze') working.frozen = true;
      else if (op === 'teardown') working.teardown = true;
      else if (op === 'cdp') result = await command(working, method, params, sessionId, fixtureRoot);
      else throw Error('Unsupported operation.');
      send({ id, result });
    } catch (error) { send({ id, error: error.message }); }
  }
  peer.relay = message => { if (ready) send(message); };
  return handshake;
}

chrome.debugger.onEvent.addListener(async (source, method, params) => {
  const tab = working;
  if (source.tabId !== tab?.id || !socket?.relay) return;
  if (method === 'Target.attachedToTarget') {
    const target = { tabId: source.tabId, sessionId: params.sessionId };
    try {
      await fence(target);
      tab.targets.add(params.sessionId);
    } catch {
      await closeTab(tab);
      return;
    }
  }
  if (method === 'Target.detachedFromTarget') {
    tab.targets.delete(params.sessionId);
    for (const key of tab.paused.keys()) if (key.startsWith(params.sessionId + ':')) tab.paused.delete(key);
  }
  if (method === 'Fetch.requestPaused') tab.paused.set(targetKey(source) + ':' + params.requestId, params);
  if (tab === working) socket?.relay({ sessionId: source.sessionId, method, params });
});
chrome.debugger.onDetach.addListener(source => {
  const tab = working;
  if (tab?.id === source.tabId) {
    tab.removing ??= remove(tab.id);
    queue(() => working === tab ? closeTab(tab) : undefined).catch(() => {});
  }
});
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.url !== chrome.runtime.getURL('pair.html')) return;
  restored.then(async () => {
    await queue(closeTab);
    await chrome.storage.session.remove(retryKey);
    await connect(message.pairing);
    await chrome.storage.local.set({ pairing: message.pairing });
    reply({ paired: true });
  }).catch(error => reply({ error: error.message }));
  return true;
});
// Register these events so Chrome starts ownership recovery on launch and updates.
chrome.runtime.onStartup.addListener(() => {});
chrome.runtime.onInstalled.addListener(() => {});
restored.then(() => Promise.all([chrome.storage.local.get('pairing'), chrome.storage.session.get(retryKey)]))
  .then(([settings, retryState]) => {
    if (pairing || !settings.pairing) return;
    const budget = retryState[retryKey];
    if (budget?.port !== settings.pairing.port) return connect(settings.pairing);
    if (budget.at !== null) retry = setTimeout(() => {
      if (!pairing) connect(settings.pairing, budget.attempt).catch(() => {});
    }, Math.max(0, budget.at - Date.now()));
  }).catch(() => {});
