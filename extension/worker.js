const ruleIds = [1];
const cdpMethods = new Set([
  'DOM.resolveNode', 'DOM.setFileInputFiles', 'DOMDebugger.getEventListeners', 'DOMSnapshot.captureSnapshot',
  'Fetch.continueRequest', 'Fetch.continueResponse', 'Fetch.enable', 'Fetch.failRequest', 'Fetch.fulfillRequest',
  'Input.dispatchKeyEvent', 'Network.setBypassServiceWorker', 'Network.setCacheDisabled',
  'Page.addScriptToEvaluateOnNewDocument', 'Page.captureScreenshot', 'Page.enable', 'Page.getLayoutMetrics', 'Page.navigate',
  'Runtime.callFunctionOn', 'Runtime.enable', 'Runtime.evaluate', 'Runtime.releaseObject', 'Runtime.releaseObjectGroup',
  'Runtime.runIfWaitingForDebugger', 'Target.setAutoAttach',
]);
let working;
let socket;
let retry;
let pairing;
let commands = Promise.resolve();

async function closeTab() {
  const tab = working;
  if (!tab) return;
  try { await chrome.tabs.remove(tab.id); }
  catch (error) {
    if (await chrome.tabs.get(tab.id).catch(() => null)) throw error;
  }
  if (working === tab) working = undefined;
  await chrome.storage.session.remove('workingTab');
  await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: ruleIds });
}

const restored = (async () => {
  const { workingTab } = await chrome.storage.session.get('workingTab');
  if (Number.isInteger(workingTab)) {
    working = { id: workingTab };
    await closeTab();
  }
})();

function queue(operation) {
  const next = commands.then(operation);
  commands = next.catch(() => {});
  return next;
}

async function openTab() {
  if (working) throw Error('A working tab is already open.');
  const tab = await chrome.tabs.create({ url: 'about:blank', active: false });
  working = tab;
  try {
    await chrome.storage.session.set({ workingTab: tab.id });
    await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: ruleIds, addRules: [
      { id: 1, action: { type: 'block' }, condition: { tabIds: [tab.id], resourceTypes: ['websocket', 'webtransport'] } },
    ] });
    await chrome.debugger.attach({ tabId: tab.id }, '1.3');
  } catch (error) {
    await closeTab();
    throw error;
  }
}

function connect(settings) {
  if (!settings || !Number.isInteger(settings.port) || settings.port < 1 || settings.port > 65535 ||
      !/^[a-f0-9]{64}$/.test(settings.token)) throw Error('Enter the service port and the pairing token.');
  const previous = socket;
  pairing = settings;
  clearTimeout(retry);
  if (previous && previous.readyState < WebSocket.CLOSING) previous.close();
  const peer = new WebSocket(`ws://127.0.0.1:${settings.port}/v1/extension`, ['fc-cdp-v1', settings.token]);
  socket = peer;
  const send = message => { if (peer.readyState === WebSocket.OPEN) peer.send(JSON.stringify(message)); };
  const heartbeat = setInterval(() => send({ method: 'ping' }), 15000);
  const handshake = new Promise((resolve, reject) => {
    peer.addEventListener('open', resolve, { once: true });
    peer.addEventListener('close', () => reject(Error('Check the service port and pairing token.')), { once: true });
  });
  peer.addEventListener('close', () => {
    clearInterval(heartbeat);
    if (socket !== peer) return;
    socket = undefined;
    queue(closeTab).catch(() => {});
    retry = setTimeout(() => connect(settings).catch(() => {}), 2000);
  });
  peer.addEventListener('message', async event => {
    if (socket !== peer) return;
    const { id, op, method, params, sessionId } = JSON.parse(event.data);
    if (method === 'pong') return;
    try {
      let result;
      if (op === 'open') await queue(async () => {
        if (socket !== peer) throw Error('Extension disconnected');
        await openTab();
      });
      else if (op === 'close') await queue(closeTab);
      else if (op === 'cdp' && working) {
        if (!cdpMethods.has(method)) throw Error('Unsupported debugger command.');
        const target = sessionId ? { tabId: working.id, sessionId } : { tabId: working.id };
        result = await chrome.debugger.sendCommand(target, method, params);
      } else throw Error('Open a working tab first.');
      send({ id, result });
    } catch (error) { send({ id, error: error.message }); }
  });
  return handshake;
}

chrome.debugger.onEvent.addListener((source, method, params) => {
  if (source.tabId === working?.id && socket?.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify({ sessionId: source.sessionId, method, params }));
  }
});
chrome.debugger.onDetach.addListener(source => {
  const tab = working;
  if (tab?.id === source.tabId) queue(() => working === tab ? closeTab() : undefined).catch(() => {});
});
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.url !== chrome.runtime.getURL('pair.html')) return;
  restored.then(async () => {
    await queue(closeTab);
    await connect(message.pairing);
    await chrome.storage.local.set({ pairing: message.pairing });
    reply({ paired: true });
  }).catch(error => reply({ error: error.message }));
  return true;
});
restored.then(() => chrome.storage.local.get('pairing')).then(settings => {
  if (!pairing && settings.pairing) return connect(settings.pairing);
}).catch(() => {});
