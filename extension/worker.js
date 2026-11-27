import { attachment, channelSource, fencedHeaders, protectedRead, speculative } from './browser-policy.js';
import { clickFenceSource, clickOptions } from './click-policy.js';
import { fixtureEndpoint, fixtureExpression } from './fixture-policy.js';
import { installFileProof } from './file-policy.js';
import { mutate } from './dispatch.js';
import { readExpressions, readFunctions, writeFunctions } from './protocol-commands.js';
import { frameCodec, nonce, protocol, reconnectDelay, sign, validNonce, verify } from './pairing.js';

const ruleIds = [1, 2, 3];
const resourceTypes = Object.values(chrome.declarativeNetRequest.ResourceType);
const pingIntervalMs = 15000;
const pongTimeoutMs = 4000;
const cdpMethods = new Set([
  'DOM.resolveNode', 'DOM.setFileInputFiles', 'DOMDebugger.getEventListeners', 'DOMSnapshot.captureSnapshot',
  'Input.dispatchKeyEvent', 'Page.captureScreenshot', 'Page.createIsolatedWorld',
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
  const next = commands.then(() => operation());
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
  await tab.sealed?.catch(() => {});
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
  if (ids.size) {
    await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: ruleIds,
      addRules: [allNetworkRule([...ids])] });
    await Promise.all([...ids].map(remove));
  }
  await chrome.storage.local.remove(ownershipKey);
  await chrome.storage.session.remove('workingTab');
  await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: ruleIds });
})();

const policySource = '(' + installFileProof + ')();' + channelSource(true);
const initSource = clickFenceSource() + policySource;
const debuggerCommand = (target, method, params) => chrome.debugger.sendCommand(target, method, params);
const attachParams = { autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: [{ type: 'iframe' }, { exclude: true }] };
const targetKey = source => source.sessionId ?? '';

async function fence(target, fixtureKey, profile) {
  const send = (method, params) => {
    const start = profile && performance.now();
    const pending = debuggerCommand(target, method, params);
    if (!profile) return pending;
    return pending.finally(() => {
      profile['Worker ' + method] = { calls: 1, ms: performance.now() - start };
    });
  };
  await Promise.all([
    send('Network.enable'),
    send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] }),
    send('Network.setBypassServiceWorker', { bypass: true }),
    send('Network.setCacheDisabled', { cacheDisabled: true }),
    ...(!target.sessionId ? [send('Page.setPrerenderingAllowed', { isAllowed: false })] : []),
    send('Runtime.addBinding', { name: '__fcTeardownAttempt' }).then(() =>
      send('Page.addScriptToEvaluateOnNewDocument', {
        source: fixtureKey ? clickFenceSource({ ...clickOptions, fixtureKey }) + policySource : initSource, runImmediately: true,
      })),
    send('Target.setAutoAttach', attachParams),
  ]);
}

function allNetworkRule(tabIds) {
  return { id: 1, action: { type: 'block' }, condition: { tabIds, resourceTypes } };
}

function tabRules(tab, hydrating) {
  const condition = { tabIds: [tab.id] };
  const block = (id, fields) => ({ id, action: { type: 'block' }, condition: { ...condition, ...fields } });
  const rules = hydrating ? [
    block(1, { resourceTypes: ['websocket', 'webtransport', 'csp_report'] }),
    block(2, { resourceTypes: ['main_frame', 'sub_frame'] }),
    { id: 3, priority: 2, action: { type: 'allow' }, condition: { ...condition,
      resourceTypes: ['main_frame', 'sub_frame'], regexFilter: '^https?://(' +
        tab.hosts.map(host => host.replaceAll('.', '\\.')).join('|') + ')(:[0-9]+)?/' } },
  ] : [allNetworkRule([tab.id])];
  return chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: ruleIds, addRules: rules });
}

function freezeTab(tab) {
  tab.frozen = true;
  return tab.sealed ??= tabRules(tab, false).catch(error => {
    void closeTab(tab).catch(() => {});
    throw error;
  });
}

async function openTab(settings, fixture, profile) {
  if (working) throw Error('A working tab is already open.');
  const marker = nonce();
  await chrome.storage.local.set({ [ownershipKey]: { marker } });
  const tab = await chrome.tabs.create({ url: 'about:blank', active: false });
  working = { id: tab.id, paused: new Map(), network: new Map(), frozen: false, hosts: settings.hosts, fixtureRoot: settings.fixtureRoot, targets: new Set(['']) };
  if (fixture === true) {
    working.fixtureKey = nonce();
    working.fixtureOrigin = `http://127.0.0.1:${settings.port}`;
  }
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
      tabRules(working, false),
      chrome.debugger.attach(target, '1.3').then(() => fence(target, working.fixtureKey, profile)),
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
  tab.paused.delete(key);
  if (method === 'Fetch.failRequest') return fail();
  if (tab.teardown || !reads.test(request.method) || request.hasPostData || protectedRead(request.url) ||
      speculative(request.headers) || tab.frozen ||
      resourceType === 'Document' && !tab.hosts.includes(new URL(request.url).hostname)) {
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

async function command(tab, method, params = {}, sessionId) {
  const target = sessionId ? { tabId: tab.id, sessionId } : { tabId: tab.id };
  if (!tab.targets.has(targetKey(target))) throw Error('Unknown debugger target.');
  if (['Fetch.continueRequest', 'Fetch.continueResponse', 'Fetch.failRequest', 'Fetch.fulfillRequest'].includes(method)) {
    return requestCommand(tab, target, method, params);
  }
  if (method === 'Page.navigate') {
    const url = new URL(params.url);
    if (sessionId || (tab.teardown ? url.href !== 'about:blank' :
        tab.frozen || tab.entry || protectedRead(url.href) || !tab.hosts.includes(url.hostname))) {
      throw Error('Navigation refused by the tab fence.');
    }
    if (tab.teardown) {
      await debuggerCommand(target, 'Runtime.evaluate', { expression: "location.replace('about:blank')" });
      return {};
    }
    tab.entry = url.href.split('#')[0];
    await tabRules(tab, true);
    return debuggerCommand(target, method, { url: url.href });
  }
  if (!cdpMethods.has(method)) throw Error('Unsupported debugger command.');
  if (method === 'Runtime.evaluate') {
    if (!readExpressions.has(params.expression)) throw Error('Unsupported browser expression.');
    return debuggerCommand(target, method, { expression: params.expression, contextId: params.contextId, returnByValue: true });
  }
  if (method === 'Runtime.callFunctionOn') {
    const fn = params.functionDeclaration;
    if (writeFunctions.has(fn)) {
      if (fn === mutate.toString() && params.arguments?.[0]?.value !== 'date') throw Error('Unsupported main-world write.');
      await freezeTab(tab);
    } else if (!readFunctions.has(fn)) throw Error('Unsupported browser function.');
    return debuggerCommand(target, method, { functionDeclaration: fn, objectId: params.objectId,
      arguments: params.arguments?.map(arg => ({ value: arg.value })), returnByValue: true, awaitPromise: true });
  }
  if (method === 'DOM.setFileInputFiles') {
    if (!Array.isArray(params.files) || params.files.length !== 1 ||
        !['anorha-test.pdf', 'anorha-test.png'].some(name => params.files[0] === tab.fixtureRoot + '/' + name) ||
        !Number.isSafeInteger(params.backendNodeId)) throw Error('Select a synthetic fixture.');
    await freezeTab(tab);
    return debuggerCommand(target, method, { files: params.files, backendNodeId: params.backendNodeId });
  }
  if (method === 'Input.dispatchKeyEvent') {
    const keys = { ArrowDown: 40, Escape: 27 };
    if (!Object.hasOwn(keys, params.key) || !['rawKeyDown', 'keyUp'].includes(params.type)) throw Error('Unsupported key.');
    await freezeTab(tab);
    const { type, key } = params;
    return debuggerCommand(target, method, { type, key, code: key, windowsVirtualKeyCode: keys[key] });
  }
  if (method === 'Page.createIsolatedWorld') {
    return debuggerCommand(target, method, { frameId: params.frameId, worldName: 'fc-dispatch' });
  }
  return debuggerCommand(target, method, params);
}

async function withNode(tab, sessionId, { backendNodeId, executionContextId, fn, args }, listeners) {
  const send = (method, params) => command(tab, method, params, sessionId);
  if (!Number.isSafeInteger(backendNodeId) || executionContextId !== undefined && !Number.isSafeInteger(executionContextId)) {
    throw Error('Invalid browser node.');
  }
  if (!listeners && (!Array.isArray(args) || !readFunctions.has(fn) && !writeFunctions.has(fn))) {
    throw Error('Unsupported browser function.');
  }
  const { object } = await send('DOM.resolveNode', { backendNodeId, executionContextId });
  const { objectId } = object;
  try {
    if (listeners) {
      const result = await send('DOMDebugger.getEventListeners', { objectId });
      return result.listeners.map(item => item.type);
    }
    const result = await send('Runtime.callFunctionOn', { objectId, functionDeclaration: fn,
      arguments: args.map(value => ({ value })) });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description ?? 'Browser evaluation failed');
    return result.result.value;
  } finally {
    send('Runtime.releaseObject', { objectId }).catch(() => {});
  }
}

function reconnect(settings, attempt) {
  const delay = reconnectDelay(attempt);
  const at = delay === undefined ? null : Date.now() + delay;
  chrome.storage.session.set({ [retryKey]: { port: settings.port, attempt: attempt + 1, at } }).catch(() => {});
  if (at !== null) retry = setTimeout(() => connect(settings, attempt + 1).catch(() => {}), delay);
}

function connect(settings, attempt = 0) {
  if (!settings || !Number.isInteger(settings.port) || settings.port < 1 || settings.port > 65535 ||
      !validNonce(settings.token) || !Array.isArray(settings.hosts) || !settings.hosts.length ||
      !settings.hosts.every(host => typeof host === 'string' && /^[a-z\d]+(?:[.\-][a-z\d]+)*$/i.test(host)) ||
      !validFixtureRoot(settings.fixtureRoot)) throw Error('Enter the port, pairing token, approved hosts and fixture folder.');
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
  let pongTimer;
  let ping;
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
          heartbeat = setInterval(() => {
            ping = nonce();
            send({ method: 'ping', ping });
            pongTimer = setTimeout(() => {
              const tab = working;
              if (tab) void cutOff(tab).catch(() => {});
              disconnect();
            }, pongTimeoutMs);
          }, pingIntervalMs);
          resolve();
        }, disconnect);
        return;
      }
      try {
        const message = JSON.parse(event.data);
        if (state === 'challenge' && message.method === 'challenge' && validNonce(message.service) &&
            message.fixtureRoot === settings.fixtureRoot) {
          state = 'verifying';
          const args = [client, message.service, settings.fixtureRoot];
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
    clearTimeout(pongTimer);
    if (socket !== peer) return;
    socket = undefined;
    if (working) void cutOff(working).catch(() => {});
    reconnect(settings, ready ? 0 : attempt);
  });
  async function handle({ id: commandId, op, method, params, sessionId, ping: pong, fixture, profile }) {
    if (socket !== peer || !ready) return;
    let id;
    try {
      id = commandId;
      if (method === 'pong' && ping && pong === ping) {
        clearTimeout(pongTimer);
        ping = undefined;
      }
      if (method === 'pong' || id === undefined) return;
      let result;
      if (op === 'open') result = await queue(async () => {
        if (socket !== peer) throw Error('Extension disconnected');
        const timings = profile === true ? {} : undefined;
        await openTab(settings, fixture, timings);
        return timings && { profile: timings };
      });
      else if (op === 'close') await queue(closeTab);
      else if (!working) throw Error('Open a working tab first.');
      else if (op === 'freeze') await freezeTab(working);
      else if (op === 'teardown') {
        working.teardown = true;
        await freezeTab(working);
      }
      else if (op === 'clear') {
        const tab = working;
        if (!tab.teardown) throw Error('The tab fence must be closed before teardown.');
        const target = { tabId: tab.id };
        await debuggerCommand(target, 'Runtime.evaluate', { expression: "location.replace('about:blank')" });
        const deadline = performance.now() + 1000;
        while (true) {
          const settled = await debuggerCommand(target, 'Runtime.evaluate', {
            expression: 'location.href === "about:blank"', returnByValue: true,
          }).catch(() => undefined);
          if (settled?.result?.value === true) break;
          if (performance.now() >= deadline) throw Error('The working tab did not reach about:blank.');
          await new Promise(resolve => setTimeout(resolve, 10));
        }
      }
      else if (op === 'fixture') {
        const tab = working;
        const endpoint = tab.fixtureKey && tab.entry && fixtureEndpoint(tab.entry, tab.fixtureOrigin);
        if (!endpoint || tab.teardown || params?.url !== tab.entry || params?.endpoint !== endpoint ||
            !['continue', 'propose', 'commit'].includes(params?.op)) throw Error('Fixture action refused by the tab fence.');
        await freezeTab(tab);
        const { result: evaluated, exceptionDetails } = await debuggerCommand({ tabId: tab.id }, 'Runtime.evaluate', {
          expression: fixtureExpression(tab.fixtureKey, params), returnByValue: true,
        });
        if (exceptionDetails) throw Error('Fixture action failed.');
        result = evaluated.value;
      }
      else if (op === 'node' || op === 'listeners') result = await withNode(working, sessionId, params, op === 'listeners');
      else if (op === 'cdp') result = await command(working, method, params, sessionId);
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
  if (method.startsWith('Network.')) {
    if (!tab.frozen) return;
    const key = targetKey(source) + ':' + params.requestId;
    if (method === 'Network.requestWillBeSent' && /^https?:/.test(params.request.url)) {
      const url = new URL(params.request.url);
      tab.network.set(key, { url: url.origin + url.pathname, method: params.request.method,
        resource: params.type, teardown: Boolean(tab.teardown) });
    }
    if (['Network.loadingFinished', 'Network.loadingFailed'].includes(method)) {
      const request = tab.network.get(key);
      tab.network.delete(key);
      if (request && params.errorText === 'net::ERR_BLOCKED_BY_CLIENT') {
        socket?.relay({ sessionId: source.sessionId, method: 'FC.networkBlocked', params: request });
      }
    }
    return;
  }
  if (method === 'Fetch.requestPaused') {
    tab.paused.set(targetKey(source) + ':' + params.requestId, params);
    tab.network.delete(targetKey(source) + ':' + params.networkId);
  }
  if (tab === working) socket?.relay({ sessionId: source.sessionId, method, params });
});
function cutOff(tab) {
  const sealed = freezeTab(tab);
  tab.removing ??= remove(tab.id);
  return queue(async () => {
    await sealed.catch(() => {});
    if (working === tab) await closeTab(tab);
  });
}

chrome.debugger.onDetach.addListener(source => {
  if (working?.id === source.tabId) void cutOff(working).catch(() => {});
});
chrome.tabs.onRemoved.addListener(id => {
  if (working?.id === id) {
    const tab = working;
    tab.removing ??= Promise.resolve();
    void queue(() => working === tab && closeTab(tab)).catch(() => {});
  }
});

function validFixtureRoot(path) {
  return typeof path === 'string' && path.startsWith('/') && !path.endsWith('/') &&
    !path.includes('\\\\') && !path.includes('\0') && path.slice(1).split('/').every(part => part && part !== '..' && part !== '.');
}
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
