export const robotsUserAgent = 'Hopper';
const product = robotsUserAgent.toLowerCase();
const legacyAgent = 'formcompiler';
const robotPath = value => value.replace(/[^\x00-\x7f]+/gu, encodeURI).replace(/%[0-9a-f]{2}/gi, pair => {
  const char = String.fromCharCode(Number.parseInt(pair.slice(1), 16));
  return /^[a-z0-9._~-]$/i.test(char) ? char : pair.toUpperCase();
});

function robotRuleSets(text, agent = product) {
  const groups = [];
  let group;
  for (const raw of text.split(/\r?\n/)) {
    const match = /^([^:]+):\s*(.*)$/.exec(raw.replace(/#.*/, '').trim());
    if (!match) continue;
    const [, rawKey, value] = match;
    const key = rawKey.trim().toLowerCase();
    if (key === 'user-agent' && value) {
      if (!group || group.hasRules) groups.push(group = { agents: [], rules: [], hasRules: false });
      group.agents.push(value.toLowerCase());
    } else if (group && ['allow', 'disallow'].includes(key)) {
      group.hasRules = true;
      if (!value) continue;
      const end = value.endsWith('$');
      const path = robotPath(end ? value.slice(0, -1) : value);
      const pattern = path.split('*').map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*');
      group.rules.push({ pattern: new RegExp('^' + pattern + (end ? '$' : '')), allow: key === 'allow',
        length: path.replaceAll('*', '').length });
    }
  }
  const exact = groups.filter(group => group.agents.includes(agent));
  const legacy = agent === product ? groups.filter(group => group.agents.includes(legacyAgent)) : [];
  const wildcard = groups.filter(group => group.agents.includes('*'));
  // When both names have rules, either can still disallow a path.
  const sets = exact.length ? [exact, legacy] : [legacy.length ? legacy : wildcard];
  return sets.map(set => set.flatMap(group => group.rules)
    .sort((a, b) => b.length - a.length || Number(b.allow) - Number(a.allow)));
}

export function robotRules(text, agent = product) {
  return robotRuleSets(text, agent)[0];
}

export function robotsAdmission({ read = fetch, record } = {}) {
  const origins = new Map();
  async function policy(origin) {
    const url = origin + '/robots.txt';
    const observation = { url };
    try {
      const response = await read(url, { redirect: 'manual', signal: AbortSignal.timeout(7000),
        headers: { 'User-Agent': robotsUserAgent } });
      observation.status = response.status;
      if (response.ok) observation.text = (await response.text()).slice(0, 512000);
      else await response.body?.cancel();
    } catch (error) { observation.error = String(error); }
    await record?.(observation);
    if (/the use of robots or other automated means.*(?:prohibited|permission)/i.test(observation.text ?? '')) {
      return { denied: 'robots.txt requires permission for automated access' };
    }
    if (observation.text !== undefined) return { ruleSets: robotRuleSets(observation.text) };
    if ([404, 410].includes(observation.status)) return { ruleSets: [] };
    return { denied: 'robots.txt unavailable' + (observation.status ? ' (HTTP ' + observation.status + ')' : '') };
  }
  return async raw => {
    const url = new URL(raw);
    if (!origins.has(url.origin) || origins.get(url.origin).expires <= Date.now()) {
      origins.set(url.origin, { expires: Date.now() + 3600000, pending: policy(url.origin) });
    }
    const { ruleSets, denied } = await origins.get(url.origin).pending;
    const path = robotPath(url.pathname + url.search);
    if (denied || ruleSets.some(group => group.find(rule => rule.pattern.test(path))?.allow === false)) {
      throw Error((denied ?? 'robots.txt disallows this path') + ' at ' + url.origin + url.pathname);
    }
  };
}
