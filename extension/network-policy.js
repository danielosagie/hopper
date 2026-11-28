const dnr = chrome.declarativeNetRequest;
const resourceTypes = Object.values(dnr.ResourceType);
const documentTypes = ['main_frame', 'sub_frame'];
const hydrationTypes = resourceTypes.filter(type =>
  !documentTypes.includes(type) && !['csp_report', 'websocket', 'webtransport'].includes(type));
const hydrationMethods = ['get', 'head', 'options'];
const denyId = 100;
const pairingId = 101;
const browseId = 102;
export const attachedRuleIds = [103];

export async function installProfileFence(port) {
  const addRules = [{ id: denyId, priority: 1, action: { type: 'block' }, condition: { resourceTypes } }];
  if (port) addRules.push({
    id: pairingId, priority: 3, action: { type: 'allow' },
    condition: { initiatorDomains: [chrome.runtime.id], resourceTypes: ['websocket'],
      regexFilter: `^ws://127\\.0\\.0\\.1:${port}/v1/extension$`, isUrlFilterCaseSensitive: true },
  });
  const ruleIds = [denyId, pairingId];
  await dnr.updateDynamicRules({ removeRuleIds: ruleIds, addRules });
  const installed = await dnr.getDynamicRules({ ruleIds });
  const deny = installed.find(rule => rule.id === denyId);
  if (deny?.action.type !== 'block' || !resourceTypes.every(type => deny.condition.resourceTypes.includes(type))) {
    throw Error('Chrome did not install the profile network block.');
  }
}

export async function hasProfileFence() {
  return (await dnr.getDynamicRules({ ruleIds: [denyId] })).length !== 0;
}

export function clearAttachedRule() {
  return dnr.updateSessionRules({ removeRuleIds: attachedRuleIds });
}

export function clearAllowances(slots) {
  return dnr.updateSessionRules({ removeRuleIds: [browseId, ...slots.flatMap(slot => slot.ruleIds)] });
}

export function allowBrowsing(enabled) {
  const addRules = enabled ? [{ id: browseId, priority: 2, action: { type: 'allow' },
    condition: { resourceTypes } }] : [];
  return dnr.updateSessionRules({ removeRuleIds: [browseId], addRules });
}

export function setTabRules(tab, ruleIds, hydrating = false) {
  const [block, documents, resources] = ruleIds;
  const tabIds = [tab.id];
  const allow = (id, types, regexFilter) => ({ id, priority: 2, action: { type: 'allow' },
    condition: { tabIds, resourceTypes: types, regexFilter, requestMethods: hydrationMethods } });
  const addRules = hydrating ? [
    allow(documents, documentTypes, '^https?://(' + tab.hosts.map(host => host.replaceAll('.', '\\.')).join('|') + ')(:[0-9]+)?/'),
    allow(resources, hydrationTypes, '^https?://'),
  ] : [{ id: block, priority: 3, action: { type: 'block' }, condition: { tabIds, resourceTypes } }];
  return dnr.updateSessionRules({ removeRuleIds: ruleIds, addRules });
}

// Chrome removes DNR rules while an extension is disabled. A policy already
// parsed by a working document still applies to its subsequent resource loads.
export function sealDocument() {
  if (!/^https?:$/.test(location.protocol)) return true;
  if (!document.head) return false;
  const policy = document.createElement('meta');
  policy.httpEquiv = 'Content-Security-Policy';
  policy.content = [
    "default-src 'none'", "script-src 'unsafe-inline' 'unsafe-eval' blob: data:",
    "style-src 'unsafe-inline' blob: data:", 'img-src blob: data:', 'font-src blob: data:',
    'media-src blob: data:', "form-action 'none'",
  ].join('; ');
  document.head.append(policy);
  policy.remove();
  document.documentElement.setAttribute('data-fc-network-sealed', '');
  return true;
}
