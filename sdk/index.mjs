export class HopperError extends Error {
  constructor(status, error) {
    super(error?.message ?? `Hopper HTTP ${status}`);
    this.name = 'HopperError';
    this.status = status;
    this.code = error?.code;
    this.fix = error?.fix;
    this.details = error;
  }
}

function requester({ baseUrl = 'http://127.0.0.1:4747', token, fetch: fetcher = globalThis.fetch } = {}) {
  const base = baseUrl.replace(/\/$/, '');
  return async (path, method = 'GET', body, envelope = false) => {
    const headers = token ? { Authorization: 'Bearer ' + token } : {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    let response;
    try {
      response = await fetcher(base + path, {
        method, headers, body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new HopperError(0, { code: 'service_unreachable', message: 'Hopper could not reach its service.',
        fix: 'Start hopper serve and check the service URL.' });
    }
    if (response.status === 204) return;
    const result = await response.json().catch(() => null);
    if (envelope && typeof result?.ok === 'boolean') return result;
    if (!response.ok) throw new HopperError(response.status, result?.error);
    if (envelope && !result?.error) throw new HopperError(response.status, { code: 'invalid_response',
      message: 'Hopper did not return a v2 response.', fix: 'Check the service URL and version.' });
    return result;
  };
}

const asSource = source => typeof source === 'string' ? { url: source } : source;
const asSession = session => typeof session === 'string' ? session : session?.sessionId ?? session?.id;

export function createHopper(options) {
  const request = requester(options);
  const call = (verb, body) => request('/v2/' + verb, 'POST', body, true);
  return {
    see: (source, options) => call('see', { ...asSource(source), ...options }),
    act: (session, intents) => call('act', { sessionId: asSession(session), intents }),
    interact: (verb, options) => call(verb, options),
    run: (goal, options) => call('run', { ...options, goal }),
    extract: (source, schema) => call('extract', { ...asSource(source), schema }),
    close: session => request('/v1/sessions/' + encodeURIComponent(asSession(session)), 'DELETE'),
  };
}

export function createHopperClient(options) {
  const request = requester(options);
  return {
    health: () => request('/v1/health'),
    fill: (url, data, { adapter } = {}) => request('/v1/fill', 'POST', { url, data, mode: 'dry', adapter }),
    navigate: (url, goal, data) => request('/v1/navigate', 'POST', { url, goal, data }),
    extract: (source, schema) => request('/v1/extract', 'POST', { ...(typeof source === 'string' ? { url: source } : source), schema }),
    do: (url, goal, data, { schema, adapter } = {}) => request('/v1/do', 'POST', { url, goal, data, stopAt: 'submit', schema, adapter }),
    commit: token => request('/v1/commit', 'POST', { token }),
    siteMap: () => request('/v1/site-map'),
    async session(url, { adapter } = {}) {
      const { sessionId, view } = await request('/v1/sessions', 'POST', { url, adapter });
      const path = '/v1/sessions/' + encodeURIComponent(sessionId);
      return {
        id: sessionId, initialView: view,
        view: () => request(path + '/view'),
        extract: schema => request('/v1/extract', 'POST', { sessionId, schema }),
        act: intents => request(path + '/act', 'POST', { intents }),
        close: () => request(path, 'DELETE'),
      };
    },
    tasks: {
      start: input => request('/v1/tasks', 'POST', input),
      list: () => request('/v1/tasks'),
      get: id => request('/v1/tasks/' + encodeURIComponent(id)),
      answer: (id, answers) => request('/v1/tasks/' + encodeURIComponent(id) + '/answers', 'POST', { answers }),
    },
    runs: {
      get: id => request('/v1/runs/' + encodeURIComponent(id)),
      list: ({ limit = 50, kind } = {}) => request('/v1/runs?' + new URLSearchParams({ limit, ...(kind ? { kind } : {}) })),
    },
    sites: {
      list: () => request('/v1/sites'),
      get: host => request('/v1/sites/' + encodeURIComponent(host)),
    },
  };
}

export { createHopperClient as createClient, HopperError as FormCompilerError };
