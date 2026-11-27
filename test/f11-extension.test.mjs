import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { launchExtension } from './support/extension.mjs';

test('a tab-wide DNR block prevents Fetch from both continuing and fulfilling the request', async t => {
  const arrivals = [];
  const origin = createServer((req, res) => {
    arrivals.push(req.url);
    res.end('origin');
  });
  await new Promise(resolve => origin.listen(0, '127.0.0.1', resolve));
  const app = await launchExtension();
  t.after(async () => {
    await app.close();
    await new Promise(resolve => origin.close(resolve));
  });
  const url = 'http://127.0.0.1:' + origin.address().port;
  const result = await app.worker.evaluate(async origin => {
    const tab = await chrome.tabs.create({ url: 'about:blank', active: false });
    const target = { tabId: tab.id };
    const events = [];
    const listener = async (source, method, { requestId, request } = {}) => {
      if (source.tabId !== tab.id || method !== 'Fetch.requestPaused') return;
      const path = new URL(request.url).pathname;
      events.push(path);
      const command = path.endsWith('/fulfill') ? 'Fetch.fulfillRequest' : 'Fetch.continueRequest';
      await chrome.debugger.sendCommand(target, command, path.endsWith('/fulfill') ?
        { requestId, responseCode: 200, body: btoa('CDP') } : { requestId });
    };
    chrome.debugger.onEvent.addListener(listener);
    try {
      await chrome.debugger.attach(target, '1.3');
      await chrome.debugger.sendCommand(target, 'Fetch.enable', { patterns: [{ urlPattern: '*' }] });
      const navigate = path => chrome.debugger.sendCommand(target, 'Page.navigate', { url: origin + path });
      await chrome.declarativeNetRequest.updateSessionRules({ addRules: [{ id: 730, priority: 2, action: { type: 'allow' },
        condition: { tabIds: [tab.id], regexFilter: '^' + origin.replaceAll('.', '\\.') + '/(control/continue|blocked/(fulfill|continue))$', resourceTypes: ['main_frame'] } }] });
      const positive = await navigate('/control/continue');
      await chrome.declarativeNetRequest.updateSessionRules({ addRules: [{ id: 731, priority: 3, action: { type: 'block' },
        condition: { tabIds: [tab.id], resourceTypes: Object.values(chrome.declarativeNetRequest.ResourceType) } }] });
      const fulfill = await navigate('/blocked/fulfill');
      const forward = await navigate('/blocked/continue');
      return { positive: positive.errorText ?? null, blocked: [fulfill.errorText, forward.errorText], events };
    } finally {
      await chrome.tabs.remove(tab.id);
      await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [730, 731] });
      chrome.debugger.onEvent.removeListener(listener);
    }
  }, url);
  assert.deepEqual(result, { positive: null, blocked: ['net::ERR_BLOCKED_BY_CLIENT', 'net::ERR_BLOCKED_BY_CLIENT'],
    events: ['/control/continue'] });
  assert.deepEqual(arrivals, ['/control/continue']);
  t.diagnostic('Chromium ' + app.browser + ' returned ERR_BLOCKED_BY_CLIENT before Fetch.requestPaused in both cases.');
});
