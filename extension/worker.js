import { attachment, channelSource, fencedHeaders, protectedRead, speculative } from './browser-policy.js';
import { attachedOptionReader, maxOptionBody, optionLookupBinding, optionResultBinding, optionWindowMs } from './attached-options.js';
import { clickFenceSource, clickOptions } from './click-policy.js';
import { locationReplaySource } from './offline-location.js';
import { fixtureEndpoint, fixtureExpression } from './fixture-policy.js';
import { installFileProof, maxUploadBytes, validUploadName } from './file-policy.js';
import { guardedAttachment, guardedFill, guardedMutation, mutate, validateMutation } from './dispatch.js';
import { allowBrowsing, attachedRuleIds, clearAllowances, clearAttachedRule, hasProfileFence, installProfileFence, sealDocument, setTabRules } from './network-policy.js';
import { readExpressions, readFunctions, writeFunctions } from './protocol-commands.js';
import { frameCodec, nonce, protocol, reconnectDelay, sign, validNonce, verify } from './pairing.js';
import { tabIcon, updateBanner } from './attach-ui.js';

const slots = [
  { ownership: 'ownedTab', session: 'workingTab', ruleIds: [1, 2, 3] },
  { ownership: 'ownedFixtureTab', session: 'workingFixtureTab', ruleIds: [4, 5, 6] },
];
const pingIntervalMs = 15000;
const pongTimeoutMs = 4000;
const cdpMethods = new Set([
  'Accessibility.getFullAXTree', 'DOM.resolveNode', 'DOM.setFileInputFiles', 'DOMDebugger.getEventListeners', 'DOMSnapshot.captureSnapshot',
  'Input.dispatchKeyEvent', 'Page.captureScreenshot', 'Page.createIsolatedWorld',
  'Page.enable', 'Page.getLayoutMetrics', 'Runtime.callFunctionOn', 'Runtime.enable', 'Runtime.evaluate',
  'Runtime.releaseObject', 'Runtime.releaseObjectGroup', 'Runtime.runIfWaitingForDebugger',
]);
const handshakeMs = 3000;
const retryKey = 'pairingRetry';
const reads = /^(?:GET|HEAD|OPTIONS)$/;
const working = new Map();
let attached;
const attachedKey = 'attachedTab';
const tabById = id => attached?.id === id ? attached : [...working.values()].find(tab => tab.id === id);
let socket;
let retry;
let pairing;
let browsing = false;
let dedicatedRecovery = false;
let commands = Promise.resolve();
const groupPrefix = 'Hopper ';
const groupPrefixes = [groupPrefix, 'Form Compiler '];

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

async function closeTab(tab) {
  if (!tab || working.get(tab.slot) !== tab) return;
  await beginRemoval(tab);
  await tab.sealed?.catch(() => {});
  const { ownership, session, ruleIds } = slots[tab.slot];
  await Promise.all([
    chrome.storage.local.remove(ownership),
    chrome.storage.session.remove(session),
    chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: ruleIds }),
  ]);
  working.delete(tab.slot);
}

const closeAll = () => Promise.all([...working.values()].map(closeTab));

function beginRemoval(tab) {
  tab.frozen = true;
  return tab.removing ??= setTabRules(tab, slots[tab.slot].ruleIds).catch(() => {}).then(() => remove(tab.id));
}

async function ownedTabs({ ownership, session }) {
  const [{ [ownership]: owned }, { [session]: workingId }] = await Promise.all([
    chrome.storage.local.get(ownership), chrome.storage.session.get(session),
  ]);
  const ids = new Set();
  if (Number.isInteger(workingId)) ids.add(workingId);
  if (owned && validNonce(owned.marker)) {
    const groups = await Promise.all(groupPrefixes.map(prefix => chrome.tabGroups.query({ title: prefix + owned.marker })));
    for (const group of groups.flat()) {
      for (const tab of await chrome.tabs.query({ groupId: group.id })) ids.add(tab.id);
    }
    const tab = Number.isInteger(owned.id) ? await chrome.tabs.get(owned.id).catch(() => null) : null;
    if (tab?.windowId === owned.windowId &&
        (tab.groupId === owned.groupId || owned.groupId === undefined && tab.url === 'about:blank')) ids.add(tab.id);
  }
  return [...ids];
}

async function removeOrphanGroup({ id, title }) {
  if (!groupPrefixes.some(prefix => title?.startsWith(prefix) && validNonce(title.slice(prefix.length)))) return;
  const tabs = await chrome.tabs.query({ groupId: id });
  await Promise.all(tabs.filter(tab => !tabById(tab.id)).map(tab => remove(tab.id)));
}

const restored = (async () => {
  const ownershipKeys = slots.map(slot => slot.ownership);
  const sessionKeys = slots.map(slot => slot.session);
  const { pairing: settings, ...ownership } = await chrome.storage.local.get(['pairing', ...ownershipKeys]);
  dedicatedRecovery = settings?.mode !== 'attach' && Boolean(settings || Object.keys(ownership).length || await hasProfileFence());
  if (dedicatedRecovery) await installProfileFence(settings?.port);
  await clearAllowances(slots);
  if (dedicatedRecovery) {
    const [owned, groups] = await Promise.all([Promise.all(slots.map(ownedTabs)), chrome.tabGroups.query({})]);
    await Promise.all([
      ...[...new Set(owned.flat())].map(remove),
      ...groups.map(removeOrphanGroup),
    ]);
    await Promise.all([
      chrome.storage.local.remove(ownershipKeys),
      chrome.storage.session.remove(sessionKeys),
    ]);
  }
  if (settings?.mode === 'attach') {
    const { [attachedKey]: id } = await chrome.storage.session.get(attachedKey);
    const [rule] = await chrome.declarativeNetRequest.getSessionRules({ ruleIds: attachedRuleIds });
    if (Number.isInteger(id) && rule?.condition.tabIds?.[0] === id && await chrome.tabs.get(id).catch(() => null)) {
      attached = { id, attached: true, detached: true };
      await chrome.debugger.detach({ tabId: id }).catch(() => {});
      await updateBanner(id, 'paused').catch(() => {});
    } else {
      await clearAttachedRule();
      await chrome.storage.session.remove(attachedKey);
    }
  }
  await Promise.all([
    tabIcon(),
    chrome.action.setPopup({ popup: settings?.mode === 'attach' ? '' : 'popup.html' }),
  ]);
  return settings;
})();
self.addEventListener('activate', event => event.waitUntil(restored));

const policySource = '(' + installFileProof + ')();' + channelSource(true);
const initSource = clickFenceSource() + policySource;
const attachSource = clickFenceSource() + '(' + installFileProof + ')();' + channelSource(true, true,
  `win => (${attachedOptionReader})(win, ${JSON.stringify(optionLookupBinding)}, ${JSON.stringify(optionResultBinding)})`);
const debuggerCommand = (target, method, params) => chrome.debugger.sendCommand(target, method, params);
const attachParams = { autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: [{ type: 'iframe' }, { exclude: true }] };
const targetKey = source => source.sessionId ?? '';

async function fence(target, fixtureKey, profile, loaded = false) {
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
    Promise.all([send('Runtime.addBinding', { name: '__fcTeardownAttempt' }),
      ...(loaded ? [send('Runtime.addBinding', { name: optionLookupBinding })] : []),
    ]).then(() =>
      send('Page.addScriptToEvaluateOnNewDocument', {
        source: fixtureKey ? clickFenceSource({ ...clickOptions, fixtureKey }) + policySource : loaded ? attachSource : initSource,
        runImmediately: true,
      })),
    send('Target.setAutoAttach', attachParams),
  ]);
}

async function sealFrames(tab, sessionId) {
  const target = sessionId ? { tabId: tab.id, sessionId } : { tabId: tab.id };
  const send = (method, params) => debuggerCommand(target, method, params);
  const { frameTree } = await send('Page.getFrameTree');
  async function seal({ frame, childFrames = [] }) {
    // Empty and local documents inherit the policy of the surrounding document.
    if (/^https?:/.test(frame.url)) {
      const { executionContextId } = await send('Page.createIsolatedWorld', { frameId: frame.id, worldName: 'fc-network-policy' });
      const { result } = await send('Runtime.evaluate', {
        expression: '(' + sealDocument + ')()', contextId: executionContextId, returnByValue: true,
      });
      if (result?.value !== true) throw Error('Could not seal the working document.');
    }
    await Promise.all(childFrames.map(seal));
  }
  await seal(frameTree);
}

function freezeTab(tab) {
  tab.frozen = true;
  return tab.sealed ??= (tab.attached ? Promise.resolve() : setTabRules(tab, slots[tab.slot].ruleIds)).then(() =>
    Promise.all([...tab.targets].map(sessionId => sealFrames(tab, sessionId)))).catch(error => {
    void cutOff(tab).catch(() => {});
    throw error;
  });
}

function revokeLease(tab, notify = true) {
  const previous = tab.lease;
  tab.lease = undefined;
  tab.leaseAdmitted = false;
  tab.pageEnabled.clear();
  tab.optionWindow = undefined;
  tab.optionPending.clear();
  if (notify && previous) socket?.relay({ slot: 0, lease: previous, method: 'FC.attachmentLost' });
}

async function detachTab(tab, state, closed = false) {
  if (attached !== tab) return;
  if (tab.lease) revokeLease(tab);
  tab.detached = true;
  const target = { tabId: tab.id };
  if (!closed) {
    await chrome.debugger.detach(target).catch(() => {});
    await Promise.allSettled([tabIcon(tab.id), updateBanner(tab.id, state)]);
  }
  if (state === 'paused') return;
  await clearAttachedRule();
  await chrome.storage.session.remove(attachedKey);
  attached = undefined;
}

async function toggleAttachment({ id, url, pendingUrl }) {
  if (pairing?.mode !== 'attach') return;
  if (attached?.id === id) return detachTab(attached, 'detached');
  if (attached) throw Error('Detach the other tab first.');
  if (!socket?.authenticated) throw Error('Start the paired Hopper service, then click the icon.');
  if (!url || pendingUrl || protectedRead(url)) throw Error('Open an HTTP or HTTPS page first.');

  const target = { tabId: id };
  const tab = { id, url, slot: 0, attached: true, frozen: true, targets: new Set(['']),
    children: new Map(), pageEnabled: new Set(), network: new Map(), optionPending: new Map(), fixtureRoot: pairing.fixtureRoot };
  attached = tab;
  try {
    await chrome.storage.session.set({ [attachedKey]: id });
    await setTabRules(tab, attachedRuleIds);
    await chrome.debugger.attach(target, '1.3');
    await fence(target, undefined, undefined, true);
    await debuggerCommand(target, 'Page.enable');
    const { frameTree } = await debuggerCommand(target, 'Page.getFrameTree');
    tab.loaderId = frameTree.frame.loaderId;
    tab.frameId = frameTree.frame.id;
    const current = await chrome.tabs.get(id);
    if (current.url !== url || current.pendingUrl || tab.detached) throw Error('The page changed during attachment.');
    await updateBanner(id, 'attached');
    await tabIcon(id, true);
    tab.selectable = true;
  } catch (error) {
    await detachTab(tab, null);
    throw error;
  }
}

function attachmentError(code, message) {
  return Object.assign(Error(message), { code });
}

async function openAttached(slot, url, peer) {
  if (slot !== 0) throw attachmentError('extension_attach_fixture', 'Use a dedicated profile for fixture approvals.');
  const tab = attached;
  if (!tab?.selectable || tab.detached) throw attachmentError('extension_attach_missing', 'Click the Hopper icon on the page to attach it.');
  if (tab.url !== url) throw attachmentError('extension_attach_url', 'Use the URL of the attached tab.');
  if (tab.lease) throw attachmentError('extension_busy', 'The attached tab is in use.');
  const target = { tabId: tab.id };
  const [current, { frameTree }] = await Promise.all([
    debuggerCommand(target, 'Runtime.evaluate', { expression: 'location.href', returnByValue: true }),
    debuggerCommand(target, 'Page.getFrameTree'),
  ]);
  if (frameTree.frame.loaderId !== tab.loaderId) {
    void cutOff(tab).catch(() => {});
    throw attachmentError('extension_attach_missing', 'The tab changed documents. Detach it before attaching again.');
  }
  if (current.result?.value !== tab.url) throw attachmentError('extension_attach_url', 'Use the URL of the attached tab.');
  await Promise.all([...tab.targets].map(sessionId => debuggerCommand(
    { tabId: tab.id, ...(sessionId && { sessionId }) }, 'Runtime.disable')));
  if (socket !== peer) throw Error('Extension disconnected');
  if (tab.detached || attached !== tab) throw attachmentError('extension_attach_missing', 'The tab was detached.');
  tab.lease = nonce();
  tab.optionCount = 0;
  return { lease: tab.lease };
}

function deliverOption(tab, contextId, id, result) {
  return debuggerCommand({ tabId: tab.id }, 'Runtime.evaluate', {
    contextId, expression: `globalThis.${optionResultBinding}?.(${id}, ${JSON.stringify(result ?? null)})`,
  });
}

async function optionLookup(tab, { payload, executionContextId }, relay) {
  if (executionContextId !== tab.optionContext || !tab.leaseAdmitted || payload.length > 4096) return;
  let id, url;
  try {
    const input = JSON.parse(payload);
    id = input.id;
    url = new URL(input.url);
  } catch { return; }
  if (!Number.isSafeInteger(id) || id < 1) return;
  const window = tab.optionWindow;
  if (window && performance.now() < window.until && window.urls.size < 4 && tab.optionCount < 32 &&
      url.href.length <= 2048 && !url.hash && !protectedRead(url.href) && !window.urls.has(url.href)) {
    window.urls.add(url.href);
    tab.optionCount++;
    const key = nonce();
    const request = { id, contextId: executionContextId };
    tab.optionPending.set(key, request);
    setTimeout(() => tab.optionPending.delete(key), 8000);
    relay('FC.optionLookup', { key, url: url.href });
    return;
  }
  await deliverOption(tab, executionContextId, id).catch(() => {});
  if (/^https?:$/.test(url.protocol)) relay('FC.networkBlocked', {
    method: 'GET', url: url.origin + url.pathname, resource: 'Fetch', frozen: true, source: 'attach-option',
  });
}

async function openTab(settings, slot, profile) {
  if (browsing) throw Object.assign(Error('Turn off browse mode before starting a run.'), { code: 'extension_browsing' });
  if (working.has(slot)) throw Error('A working tab is already open.');
  const { ownership, session } = slots[slot];
  const marker = nonce();
  const { id, windowId } = await chrome.tabs.create({ url: 'about:blank', active: false });
  const tab = { id, slot, paused: new Map(), network: new Map(), frozen: false,
    hosts: settings.hosts, fixtureRoot: settings.fixtureRoot, targets: new Set(['']) };
  if (slot === 1) {
    tab.fixtureKey = nonce();
    tab.fixtureOrigin = `http://127.0.0.1:${settings.port}`;
  }
  working.set(slot, tab);
  try {
    await Promise.all([
      chrome.storage.local.set({ [ownership]: { id, windowId, marker } }),
      chrome.storage.session.set({ [session]: id }),
    ]);
    const target = { tabId: id };
    const installed = await Promise.allSettled([
      (async () => {
        const groupId = await chrome.tabs.group({ tabIds: [id] });
        await chrome.tabGroups.update(groupId, { title: groupPrefix + marker });
        await chrome.storage.local.set({ [ownership]: { id, windowId, groupId, marker } });
      })(),
      setTabRules(tab, slots[slot].ruleIds),
      chrome.debugger.attach(target, '1.3').then(() => fence(target, tab.fixtureKey, profile)),
    ]);
    const failure = installed.find(result => result.status === 'rejected');
    if (failure) throw failure.reason;
  } catch (error) {
    await closeTab(tab);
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

async function command(tab, method, params = {}, sessionId, lease) {
  const target = sessionId ? { tabId: tab.id, sessionId } : { tabId: tab.id };
  const send = (name, values) => {
    if (tab.attached && (tab.detached || !lease || tab.lease !== lease)) {
      throw attachmentError('extension_attach_missing', 'The tab was detached.');
    }
    return debuggerCommand(target, name, values);
  };
  if (tab.attached && !tab.leaseAdmitted && !['Page.enable', 'Runtime.enable',
    'Runtime.runIfWaitingForDebugger', 'Page.navigate'].includes(method)) {
    throw attachmentError('extension_attach_url', 'Use the URL of the attached tab.');
  }
  if (!tab.targets.has(targetKey(target))) throw Error('Unknown debugger target.');
  if (['Fetch.continueRequest', 'Fetch.continueResponse', 'Fetch.failRequest', 'Fetch.fulfillRequest'].includes(method)) {
    if (tab.attached) throw Error('Requests are blocked on the attached tab.');
    return requestCommand(tab, target, method, params);
  }
  if (method === 'Page.navigate') {
    const url = new URL(params.url);
    if (tab.attached) {
      const current = await send('Runtime.evaluate', { expression: 'location.href', returnByValue: true });
      if (sessionId || url.href !== tab.url || current.result?.value !== tab.url) {
        throw attachmentError('extension_attach_url', 'Use the URL of the attached tab.');
      }
      if (tab.lease === lease) tab.leaseAdmitted = true;
      return {};
    }
    if (sessionId || (tab.teardown ? url.href !== 'about:blank' :
        tab.frozen || tab.entry || protectedRead(url.href) || !tab.hosts.includes(url.hostname) ||
        tab.fixtureKey && !fixtureEndpoint(url.href, tab.fixtureOrigin))) {
      throw Error('Navigation refused by the tab fence.');
    }
    if (tab.teardown) {
      await debuggerCommand(target, 'Runtime.evaluate', { expression: "location.replace('about:blank')" });
      return {};
    }
    tab.entry = url.href.split('#')[0];
    const local = !tab.fixtureKey && locationReplaySource(url.href, params.offlineLocations);
    if (local) await debuggerCommand(target, 'Page.addScriptToEvaluateOnNewDocument', { source: local });
    await setTabRules(tab, slots[tab.slot].ruleIds, true);
    if (tab.removing || tab.frozen) throw Error('The working tab is closing.');
    return debuggerCommand(target, method, { url: url.href });
  }
  if (!cdpMethods.has(method) && !(tab.attached && !sessionId && method === 'FC.optionResponse')) {
    throw Error('Unsupported debugger command.');
  }
  if (tab.attached && method === 'Page.enable') {
    const result = await send(method);
    const key = targetKey(target);
    if (!tab.pageEnabled.has(key) && tab.lease === lease) {
      tab.pageEnabled.add(key);
      for (const child of tab.children.values()) {
        if ((child.sessionId ?? '') === key) socket?.relay({ ...child, slot: 0, lease });
      }
    }
    return result;
  }
  if (method === 'Runtime.evaluate') {
    if (!readExpressions.has(params.expression)) throw Error('Unsupported browser expression.');
    return send(method, { expression: params.expression, contextId: params.contextId, returnByValue: true });
  }
  if (method === 'FC.optionResponse' && tab.attached && !sessionId) {
    const request = tab.optionPending.get(params.key);
    if (!request) return;
    tab.optionPending.delete(params.key);
    const { status, type, body } = params;
    const result = Number.isInteger(status) && status >= 200 && status < 300 && ![204, 205].includes(status) &&
      typeof type === 'string' && typeof body === 'string' && body.length <= maxOptionBody ? { status, type, body } : null;
    return deliverOption(tab, request.contextId, request.id, result).then(() => undefined);
  }
  if (method === 'Runtime.callFunctionOn') {
    const fn = params.functionDeclaration;
    if (writeFunctions.has(fn)) {
      if (fn === guardedAttachment) {
        const [name, bytes] = params.arguments?.map(arg => arg.value) ?? [];
        if (!tab.attached || !validUploadName(name) || typeof bytes !== 'string' ||
            bytes.length > Math.ceil(maxUploadBytes / 3) * 4) throw Error('Select one approved local file.');
      }
      if (fn === mutate.toString() && params.arguments?.[0]?.value !== 'date') throw Error('Unsupported main-world write.');
      await freezeTab(tab);
      if (tab.attached && tab.optionContext && !sessionId && [guardedMutation, guardedFill].includes(fn) &&
          ['choose', 'search', 'mouseChoose'].includes(params.arguments?.[0]?.value)) {
        const check = await send(method, { functionDeclaration: validateMutation, objectId: params.objectId,
          arguments: params.arguments.slice(0, 2).map(arg => ({ value: arg.value })), returnByValue: true });
        if (check.exceptionDetails) return check;
        if (tab.lease !== lease || !tab.optionContext) throw Error('The attachment changed during dispatch.');
        const window = await deliverOption(tab, tab.optionContext, 0, optionWindowMs);
        if (window.exceptionDetails) return window;
        if (tab.lease !== lease || tab.detached) throw Error('The attachment changed during dispatch.');
        tab.optionWindow = { until: performance.now() + optionWindowMs, urls: new Set() };
      }
    } else if (!readFunctions.has(fn)) throw Error('Unsupported browser function.');
    return send(method, { functionDeclaration: fn, objectId: params.objectId,
      arguments: params.arguments?.map(arg => ({ value: arg.value })), returnByValue: true, awaitPromise: true });
  }
  if (method === 'DOM.setFileInputFiles') {
    if (tab.attached) throw Error('Select an approved attachment by name.');
    if (!Array.isArray(params.files) || params.files.length !== 1 ||
        !['anorha-test.pdf', 'anorha-test.png'].some(name => params.files[0] === tab.fixtureRoot + '/' + name) ||
        !Number.isSafeInteger(params.backendNodeId)) throw Error('Select a synthetic fixture.');
    await freezeTab(tab);
    return send(method, { files: params.files, backendNodeId: params.backendNodeId });
  }
  if (method === 'Input.dispatchKeyEvent') {
    const keys = { ArrowDown: 40, Escape: 27 };
    if (!Object.hasOwn(keys, params.key) || !['rawKeyDown', 'keyUp'].includes(params.type)) throw Error('Unsupported key.');
    await freezeTab(tab);
    const { type, key } = params;
    return send(method, { type, key, code: key, windowsVirtualKeyCode: keys[key] });
  }
  if (method === 'Page.createIsolatedWorld') {
    return send(method, { frameId: params.frameId, worldName: 'fc-dispatch' });
  }
  return send(method, params);
}

async function withNode(tab, sessionId, { backendNodeId, executionContextId, fn, args }, listeners, lease) {
  const send = (method, params) => command(tab, method, params, sessionId, lease);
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
    void Promise.resolve().then(() => send('Runtime.releaseObject', { objectId })).catch(() => {});
  }
}

function reconnect(settings, attempt) {
  const delay = reconnectDelay(attempt);
  const at = delay === undefined ? null : Date.now() + delay;
  chrome.storage.session.set({ [retryKey]: { port: settings.port, attempt: attempt + 1, at } }).catch(() => {});
  if (at !== null) retry = setTimeout(() => connect(settings, attempt + 1).catch(() => {}), delay);
}

function validatePairing(settings) {
  if (!settings || !Number.isInteger(settings.port) || settings.port < 1 || settings.port > 65535 ||
      !validNonce(settings.token) || settings.pairId !== undefined && !validNonce(settings.pairId) ||
      ![undefined, 'attach', 'dedicated'].includes(settings.mode) ||
      !Array.isArray(settings.hosts) || settings.mode !== 'attach' && !settings.hosts.length ||
      !settings.hosts.every(host => typeof host === 'string' && /^[a-z\d]+(?:[.\-][a-z\d]+)*$/i.test(host)) ||
      !validFixtureRoot(settings.fixtureRoot)) throw Error('Enter the port, pairing token, approved hosts and fixture folder.');
}

function connect(settings, attempt = 0) {
  validatePairing(settings);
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
    peer.addEventListener('open', () => clear({ method: 'hello', client, pairId: settings.pairId }), { once: true });
    peer.addEventListener('close', () => {
      clearTimeout(timeout);
      reject(Error('Could not authenticate the Hopper service.'));
    }, { once: true });
    peer.addEventListener('message', async event => {
      if (socket !== peer) return;
      if (state === 'verified') {
        codec.receive(event.data, message => {
          if (ready) return void handle(message);
          if (message.method !== 'ready') throw Error('Invalid pairing confirmation.');
          clearTimeout(timeout);
          ready = true;
          peer.authenticated = true;
          chrome.storage.session.remove(retryKey).catch(() => {});
          heartbeat = setInterval(() => {
            ping = nonce();
            send({ method: 'ping', ping });
            pongTimer = setTimeout(() => {
              for (const tab of working.values()) void cutOff(tab).catch(() => {});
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
    for (const tab of working.values()) void cutOff(tab).catch(() => {});
    if (attached?.lease) revokeLease(attached);
    reconnect(settings, ready ? 0 : attempt);
  });
  async function handle({ id: commandId, op, method, params, sessionId, ping: pong, slot = 0, profile, lease }) {
    if (socket !== peer || !ready) return;
    let id;
    try {
      id = commandId;
      if (method === 'pong' && ping && pong === ping) {
        clearTimeout(pongTimer);
        ping = undefined;
      }
      if (method === 'pong' || id === undefined) return;
      if (slot !== 0 && slot !== 1) throw Error('Unknown browser tab slot.');
      let result;
      const attachMode = settings.mode === 'attach';
      const tab = attachMode ? attached : working.get(slot);
      if (op === 'open') result = await queue(async () => {
        if (socket !== peer) throw Error('Extension disconnected');
        if (attachMode) return openAttached(slot, params?.url, peer);
        const timings = profile === true ? {} : undefined;
        await openTab(settings, slot, timings);
        return timings && { profile: timings };
      });
      else if (op === 'close') await queue(() => {
        if (!attachMode) return closeTab(tab);
        if (slot === 0 && attached === tab && lease && tab?.lease === lease) revokeLease(tab, false);
      });
      else if (attachMode && (slot !== 0 || tab?.detached || !lease || tab?.lease !== lease)) {
        throw attachmentError('extension_attach_missing', 'The tab was detached.');
      }
      else if (!tab || tab.removing) throw Error('Open a working tab first.');
      else if (op === 'freeze') {
        if (!attachMode || tab.leaseAdmitted) await freezeTab(tab);
      }
      else if (op === 'teardown') {
        if (!attachMode) tab.teardown = true;
        if (!attachMode || tab.leaseAdmitted) await freezeTab(tab);
      }
      else if (op === 'clear') {
        if (!attachMode) {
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
      }
      else if (op === 'fixture') {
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
      else if (op === 'node' || op === 'listeners') result = await withNode(tab, sessionId, params, op === 'listeners', lease);
      else if (op === 'cdp') result = await command(tab, method, params, sessionId, lease);
      else throw Error('Unsupported operation.');
      if (attachMode && lease && op !== 'close' && tab?.lease !== lease) {
        throw attachmentError('extension_attach_missing', 'The tab was detached.');
      }
      send({ id, result });
    } catch (error) { send({ id, error: error.message, errorCode: error.code }); }
  }
  peer.relay = message => { if (ready) send(message); };
  return handshake;
}

chrome.debugger.onEvent.addListener(async (source, method, params) => {
  const tab = tabById(source.tabId);
  if (!tab || tab.removing || tab.detached || !tab.attached && !socket?.relay) return;
  const relay = (name, values) => {
    if (tab.attached ? !tab.lease || tab.detached : working.get(tab.slot) !== tab) return;
    socket?.relay({ slot: tab.slot, lease: tab.lease, sessionId: source.sessionId, method: name, params: values });
  };
  if (method === 'Target.attachedToTarget') {
    const target = { tabId: source.tabId, sessionId: params.sessionId };
    try {
      await fence(target, undefined, undefined, tab.attached);
      tab.targets.add(params.sessionId);
      if (tab.attached) {
        if (tab.sealed) await sealFrames(tab, params.sessionId);
        await debuggerCommand(target, 'Runtime.runIfWaitingForDebugger');
        tab.children.set(params.sessionId, { sessionId: source.sessionId, method, params });
        if (!tab.pageEnabled.has(targetKey(source))) return;
      } else if (tab.frozen) await sealFrames(tab, params.sessionId);
    } catch {
      void cutOff(tab).catch(() => {});
      return;
    }
  }
  if (method === 'Target.detachedFromTarget') {
    tab.targets.delete(params.sessionId);
    tab.children?.delete(params.sessionId);
    tab.pageEnabled?.delete(params.sessionId);
    if (!tab.attached) for (const key of tab.paused.keys()) if (key.startsWith(params.sessionId + ':')) tab.paused.delete(key);
  }
  if (tab.attached && method === 'Page.frameNavigated' && !source.sessionId && !params.frame.parentId &&
      tab.loaderId && params.frame.loaderId !== tab.loaderId) return void cutOff(tab).catch(() => {});
  if (tab.attached && !source.sessionId) {
    if (method === 'Runtime.executionContextCreated' && params.context.auxData?.isDefault &&
        params.context.auxData.frameId === tab.frameId) tab.optionContext = params.context.id;
    if (method === 'Runtime.executionContextsCleared' || method === 'Runtime.executionContextDestroyed' &&
        params.executionContextId === tab.optionContext) tab.optionContext = undefined;
    if (method === 'Runtime.bindingCalled' && params.name === optionLookupBinding) {
      await optionLookup(tab, params, relay);
      return;
    }
  }
  if (method.startsWith('Network.')) {
    const key = targetKey(source) + ':' + params.requestId;
    if (method === 'Network.requestWillBeSent' && /^https?:/.test(params.request.url)) {
      const url = new URL(params.request.url);
      tab.network.set(key, { url: url.origin + url.pathname, method: params.request.method,
        resource: params.type, frozen: tab.frozen, teardown: Boolean(tab.teardown) });
    }
    if (['Network.loadingFinished', 'Network.loadingFailed'].includes(method)) {
      const request = tab.network.get(key);
      tab.network.delete(key);
      const fence = params.blockedReason === 'csp' ? 'csp' : params.errorText === 'net::ERR_BLOCKED_BY_CLIENT' ? 'dnr' : undefined;
      if (request && fence) {
        relay('FC.networkBlocked', { ...request, source: fence });
      }
    }
    return;
  }
  if (method === 'Fetch.requestPaused') {
    if (tab.attached) {
      await debuggerCommand(source, 'Fetch.failRequest', { requestId: params.requestId, errorReason: 'BlockedByClient' }).catch(() => {});
      return;
    }
    tab.paused.set(targetKey(source) + ':' + params.requestId, params);
    tab.network.delete(targetKey(source) + ':' + params.networkId);
  }
  relay(method, params);
});
function cutOff(tab) {
  if (tab.attached) {
    if (tab.detached) return Promise.resolve();
    tab.detached = true;
    revokeLease(tab);
    return queue(() => detachTab(tab, 'paused'));
  }
  if (tab.removing) return tab.removing;
  beginRemoval(tab).catch(() => {});
  return queue(() => closeTab(tab));
}

chrome.debugger.onDetach.addListener(source => {
  const tab = tabById(source.tabId);
  if (tab && !tab.removing) void cutOff(tab).catch(() => {});
});
chrome.tabs.onRemoved.addListener(id => {
  const tab = tabById(id);
  if (tab?.attached) {
    void queue(() => detachTab(tab, null, true)).catch(() => {});
    return;
  }
  if (tab && !tab.removing) {
    tab.removing = Promise.resolve();
    void queue(() => closeTab(tab)).catch(() => {});
  }
});
chrome.tabs.onUpdated.addListener((id, { url }) => {
  if (url && attached?.id === id && attached.url && url !== attached.url) void cutOff(attached).catch(() => {});
});
chrome.action.onClicked.addListener(tab => {
  void restored.then(() => queue(() => toggleAttachment(tab))).catch(error => tabIcon(tab.id, false, error.message).catch(() => {}));
});
// Chrome can restore a tab group after the worker has already done its first scan.
function recoverGroup(group) {
  void restored.then(() => dedicatedRecovery && removeOrphanGroup(group)).catch(() => {});
}
chrome.tabGroups.onCreated.addListener(recoverGroup);
chrome.tabGroups.onUpdated.addListener(recoverGroup);

function validFixtureRoot(path) {
  return typeof path === 'string' && path.startsWith('/') && !path.endsWith('/') &&
    !path.includes('\\\\') && !path.includes('\0') && path.slice(1).split('/').every(part => part && part !== '..' && part !== '.');
}
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  const pairPage = sender.url === chrome.runtime.getURL('pair.html');
  const popup = sender.url === chrome.runtime.getURL('popup.html');
  const enrollment = sender.url?.startsWith(chrome.runtime.getURL('connect.html') + '?');
  const banner = message?.detach === true && sender.id === chrome.runtime.id && sender.tab && sender.frameId === 0;
  if (!pairPage && !popup && !banner && !enrollment) return;
  restored.then(() => queue(async () => {
    if (banner) {
      if (attached?.id !== sender.tab.id) throw Error('This tab is detached.');
      await detachTab(attached, 'detached');
      return {};
    }
    if (popup) {
      if (typeof message.browse === 'boolean') {
        if (message.browse && working.size) throw Error('Close the working tab before turning on browse mode.');
        await allowBrowsing(message.browse);
        browsing = message.browse;
      }
      const saved = (await chrome.storage.local.get('pairing')).pairing;
      return { browsing, paired: Boolean(saved) };
    }
    if (enrollment) {
      const settings = message.enroll;
      validatePairing(settings);
      const saved = (await chrome.storage.local.get('pairing')).pairing;
      if (!settings.pairId || !settings.mode || saved || settings.mode === 'attach' && await hasProfileFence()) {
        throw Error('Use a fresh Chrome profile for this pairing.');
      }
      try {
        await connect(settings);
        if (settings.mode === 'dedicated') {
          await installProfileFence(settings.port);
          dedicatedRecovery = true;
        }
        await chrome.storage.local.set({ pairing: settings });
        await chrome.action.setPopup({ popup: settings.mode === 'attach' ? '' : 'popup.html' });
      } catch (error) {
        const peer = socket;
        socket = pairing = undefined;
        peer?.close();
        clearTimeout(retry);
        await chrome.storage.session.remove(retryKey);
        throw error;
      }
      return { paired: true };
    }
    const settings = message.pairing;
    validatePairing(settings);
    if (settings.pairId || settings.mode) throw Error('Use the Hopper popup to pair with a code.');
    const previous = (await chrome.storage.local.get('pairing')).pairing;
    if (previous?.mode === 'attach') throw Error('Use a separate Chrome profile for dedicated mode.');
    await closeAll();
    await chrome.storage.session.remove(retryKey);
    await installProfileFence(settings.port);
    dedicatedRecovery = true;
    try {
      await connect(settings);
      await chrome.storage.local.set({ pairing: settings });
    } catch (error) {
      clearTimeout(retry);
      await installProfileFence(previous?.port);
      if (previous) void connect(previous).catch(() => {});
      throw error;
    }
    return { paired: true };
  })).then(reply, error => reply({ error: error.message }));
  return true;
});
// Register these events so Chrome starts ownership recovery on launch and updates.
chrome.runtime.onStartup.addListener(() => {});
chrome.runtime.onInstalled.addListener(() => {});
chrome.runtime.onExtensionLoaded?.addListener(() => {});
// Older Chrome can leave the worker idle after re-enable until the next tab activation.
chrome.tabs.onActivated.addListener(() => {});
restored.then(settings => Promise.all([settings, chrome.storage.session.get(retryKey)]))
  .then(([settings, retryState]) => {
    if (pairing || !settings) return;
    const budget = retryState[retryKey];
    if (budget?.port !== settings.port) return connect(settings);
    if (budget.at !== null) retry = setTimeout(() => {
      if (!pairing) connect(settings, budget.attempt).catch(() => {});
    }, Math.max(0, budget.at - Date.now()));
  }).catch(() => {});
