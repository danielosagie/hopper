import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { swapReady } from '../src/timing.mjs';
import { authorized, readOrCreateToken } from './auth.mjs';
import { playwrightBrowser } from './browser-adapter.mjs';
import { defaultDirectory, maxSessions as defaultMaxSessions, port as defaultPort } from './config.mjs';
import { badRequest, HttpError, notFound } from './errors.mjs';
import { localBinder } from './model.mjs';
import { browserPool } from './pool.mjs';
import { createService } from './service.mjs';
import { openStore } from './store.mjs';

const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/dashboard.css', ['dashboard.css', 'text/css; charset=utf-8']],
  ['/dashboard.mjs', ['dashboard.mjs', 'text/javascript; charset=utf-8']],
]);
const dashboard = fileURLToPath(new URL('../dashboard/', import.meta.url));
const headers = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' blob:; form-action 'self'; frame-ancestors 'none'",
  'Referrer-Policy': 'no-referrer',
};

function send(response, status, body, type = 'application/json; charset=utf-8') {
  response.writeHead(status, { ...headers, 'Content-Type': type });
  response.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
}

async function body(request) {
  let size = 0;
  const chunks = [];
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > 256 * 1024) {
      request.resume();
      throw new HttpError(413, 'request_too_large', 'JSON body limit is 256 KiB.');
    }
    chunks.push(chunk);
  }
  try {
    const parsed = JSON.parse(Buffer.concat(chunks));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  } catch {}
  throw badRequest('Provide a JSON object.');
}

function routes({ service, store, directory, token, server }) {
  return async (request, response) => {
    try {
      const port = server.address().port;
      const host = request.headers.host;
      if (host !== `127.0.0.1:${port}` && !(port === 80 && host === '127.0.0.1')) {
        throw badRequest('Use the 127.0.0.1 service address.');
      }
      const url = new URL(request.url, 'http://127.0.0.1');
      const { pathname: path } = url;
      const { method } = request;
      if (method === 'GET' && assets.has(path)) {
        const [file, type] = assets.get(path);
        return send(response, 200, await readFile(join(dashboard, file)), type);
      }
      if (method === 'POST' && path === '/v1/submit') {
        throw new HttpError(403, 'submit_disabled', 'Submitting a form requires human approval. The service has no approval flow.');
      }
      if (!authorized(request.headers.authorization, token)) {
        response.setHeader('WWW-Authenticate', 'Bearer');
        throw new HttpError(401, 'unauthorized', 'Provide the local bearer token.');
      }
      const parts = path.split('/').slice(1);
      const [, name, encodedId, operation, sequence] = parts;
      let id;
      try { id = encodedId === undefined ? undefined : decodeURIComponent(encodedId); }
      catch { throw badRequest('Invalid path encoding.'); }
      const source = { method, path };
      if (method === 'POST' && path === '/v1/sessions') {
        const { url } = await body(request);
        return send(response, 201, await service.session(url, source));
      }
      if (method === 'POST' && path === '/v1/fill') {
        const { url, data, mode } = await body(request);
        return send(response, 200, await service.fill(url, data, mode, source));
      }
      if (method === 'POST' && path === '/v1/navigate') {
        const { url, goal, data } = await body(request);
        return send(response, 200, await service.navigate(url, goal, data, source));
      }
      if (method === 'GET' && path === '/v1/site-map') {
        return send(response, 200, { edges: store.navigationEdges(), runs: store.navigationRuns() });
      }
      if (parts[0] !== 'v1') throw notFound('Route');
      if (name === 'sessions' && id) {
        if (method === 'GET' && operation === 'view' && parts.length === 4) return send(response, 200, await service.view(id));
        if (method === 'POST' && operation === 'act' && parts.length === 4) {
          const { intents } = await body(request);
          return send(response, 200, await service.act(id, intents));
        }
        if (method === 'DELETE' && parts.length === 3) {
          await service.closeSession(id);
          response.writeHead(204, headers);
          return response.end();
        }
      }
      if (method === 'GET' && name === 'runs') {
        if (parts.length === 2) {
          const limit = Number(url.searchParams.get('limit') ?? 50);
          if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw badRequest('Set limit between 1 and 200.');
          return send(response, 200, { runs: store.list(limit) });
        }
        if (id && parts.length === 3) {
          const run = store.get(id);
          if (!run) throw notFound('Run');
          return send(response, 200, run);
        }
        if (id && operation === 'screenshots' && /^\d+$/.test(sequence) && parts.length === 5) {
          const screenshot = store.screenshot(id, Number(sequence));
          if (!screenshot) throw notFound('Screenshot');
          const data = await readFile(join(directory, screenshot)).catch(error => {
            if (error.code === 'ENOENT') throw notFound('Screenshot');
            throw error;
          });
          return send(response, 200, data, 'image/png');
        }
      }
      if (method === 'GET' && name === 'sites') {
        if (parts.length === 2) return send(response, 200, { sites: store.sites() });
        if (id && parts.length === 3) {
          const site = store.site(id.toLowerCase());
          if (!site) throw notFound('Site');
          return send(response, 200, site);
        }
      }
      throw notFound('Route');
    } catch (error) {
      if (error instanceof HttpError) {
        send(response, error.status, { error: { code: error.code, message: error.message, ...error.details } });
      } else {
        send(response, 500, { error: { code: 'internal_error', message: 'The service could not finish this request.' } });
      }
    }
  };
}

export async function startServer({
  directory = defaultDirectory(), port = defaultPort, maxSessions = defaultMaxSessions,
  model = true, modelUrl, ask, resolveEntry, sessionIdleMs, migrate = true, admitNavigation, navigationDiagnostics = false, navigationReplay,
} = {}) {
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535) throw Error('Port must be between 0 and 65535.');
  if (!Number.isSafeInteger(maxSessions) || maxSessions < 1) throw Error('maxSessions must be a positive integer.');
  await swapReady();
  const tokenPath = join(directory, 'token');
  const token = await readOrCreateToken(tokenPath);
  const binder = localBinder(directory, { model, modelUrl });
  const store = openStore(directory, { migrate });
  let pool;
  let service;
  const server = createServer();
  try {
    pool = await browserPool(await playwrightBrowser(), maxSessions);
    service = createService({ directory, pool, store, ask: ask ?? binder.ask, resolveEntry, sessionIdleMs, admitNavigation, navigationDiagnostics, navigationReplay });
    server.on('request', routes({ service, store, directory, token, server }));
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', resolve);
    });
  } catch (error) {
    await pool?.close();
    store.close();
    throw error;
  }
  let closing;
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    tokenPath,
    service,
    close() {
      closing ??= (async () => {
        await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
        await service.close();
        await Promise.all([pool.close(), binder.stop?.()]);
      })().finally(() => store.close());
      return closing;
    },
  };
}
