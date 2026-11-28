import { locationResponses } from '../extension/offline-location.js';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyWithOpus } from '../src/model.mjs';
import { swapReady } from '../src/timing.mjs';
import { authorized, readOrCreateToken } from './auth.mjs';
import { playwrightBrowser } from './browser-adapter.mjs';
import { defaultDirectory, maxHeldProposals, maxSessions as defaultMaxSessions, port as defaultPort } from './config.mjs';
import { badRequest, HttpError, notFound } from './errors.mjs';
import { localBinder } from './model.mjs';
import { warmNavigation } from './navigation.mjs';
import { extensionBrowser } from './extension-adapter.mjs';
import { browserPool } from './pool.mjs';
import { createService } from './service.mjs';
import { startTraceWriter } from './trace-writer.mjs';
import { openStore } from './store.mjs';
import { createTasks } from './tasks.mjs';
import { robotsAdmission } from '../src/robots.mjs';
import { approvalFixtureRoutes } from './approval-fixtures.mjs';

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

const modelRoutes = new Set(['/v1/fill', '/v1/navigate', '/v1/extract', '/v1/do']);

function routes({ service, store, directory, token, approverToken, listenPort, traces, binder, fixtureRegistry, tasks }) {
  return async (request, response, url, path) => {
    try {
      const { method } = request;
      if (!url) throw badRequest('Invalid request URL.');
      const port = listenPort();
      const host = request.headers.host;
      if (host !== `127.0.0.1:${port}` && !(port === 80 && host === '127.0.0.1')) {
        throw badRequest('Use the 127.0.0.1 service address.');
      }
      if (path.startsWith('/fixtures/approval/') && await fixtureRegistry()?.route(request, response,
          new URL(request.url, `http://127.0.0.1:${port}`))) return;
      if (method === 'GET' && assets.has(path)) {
        const [file, type] = assets.get(path);
        return send(response, 200, await readFile(join(dashboard, file)), type);
      }
      if (path === '/v1/approvals') {
        if (!authorized(request.headers.authorization, approverToken)) {
          request.resume();
          throw new HttpError(403, 'approver_required', 'Use the approver credential from the local approver-token file.');
        }
        if (method === 'POST') {
          const { proposalId } = await body(request);
          return send(response, 201, await service.approve(proposalId));
        }
        if (method === 'DELETE') {
          const { proposalId } = await body(request);
          await service.rejectProposal(proposalId);
          response.writeHead(204, headers);
          return response.end();
        }
        throw notFound('Route');
      }
      if (!authorized(request.headers.authorization, token)) {
        response.setHeader('WWW-Authenticate', 'Bearer');
        throw new HttpError(401, 'unauthorized', 'Provide the local bearer token.');
      }
      if (method === 'GET' && path === '/v1/health') {
        return send(response, 200, { model: binder.health() });
      }
      if (method === 'GET' && path === '/v1/leads') {
        const snapshot = await readFile(join(directory, 'leads.json'), 'utf8').catch(error => {
          if (error.code === 'ENOENT') return '{"rows":[]}';
          throw error;
        });
        return send(response, 200, JSON.parse(snapshot));
      }
      if (method === 'POST' && modelRoutes.has(path) &&
          ['starting', 'reloading'].includes(binder.health().status)) {
        response.setHeader('Retry-After', '1');
        request.resume();
        throw new HttpError(503, 'model_loading', 'The local model is loading. Retry when it is ready.');
      }
      const parts = path.split('/').slice(1);
      const [, name, encodedId, operation, sequence] = parts;
      let id;
      try { id = encodedId === undefined ? undefined : decodeURIComponent(encodedId); }
      catch { throw badRequest('Invalid path encoding.'); }
      const source = { method, path };
      if (method === 'POST' && path === '/v1/commit') {
        const { token } = await body(request);
        return send(response, 200, await service.commit(token));
      }
      if (method === 'POST' && path === '/v1/sessions') {
        const { url, adapter } = await body(request);
        return send(response, 201, await service.session(url, source, adapter));
      }
      if (method === 'POST' && path === '/v1/fill') {
        const { url, data, mode, adapter } = await body(request);
        const result = await service.fill(url, data, mode, source, adapter);
        if (response.destroyed) service.afterFillResponse(result.runId);
        else {
          response.once('finish', () => service.afterFillResponse(result.runId));
          response.once('close', () => { if (!response.writableFinished) service.afterFillResponse(result.runId); });
        }
        return send(response, 200, result);
      }
      if (method === 'POST' && path === '/v1/navigate') {
        const { url, goal, data } = await body(request);
        return send(response, 200, await service.navigate(url, goal, data, source));
      }
      if (method === 'POST' && path === '/v1/extract') {
        return send(response, 200, await service.extract(await body(request), source));
      }
      if (method === 'POST' && path === '/v1/do') {
        return send(response, 200, await service.perform(await body(request), source));
      }
      if (method === 'GET' && path === '/v1/site-map') {
        return send(response, 200, { edges: store.navigationEdges(), runs: store.navigationRuns() });
      }
      if (parts[0] !== 'v1') throw notFound('Route');
      if (name === 'tasks' && tasks) {
        if (parts.length === 2 && method === 'POST') return send(response, 202, tasks.create(await body(request)));
        if (parts.length === 2 && method === 'GET') return send(response, 200, { tasks: tasks.list() });
        if (id && parts.length === 3 && method === 'GET') return send(response, 200, tasks.get(id));
        if (id && parts.length === 4 && operation === 'answers' && method === 'POST') {
          return send(response, 202, tasks.answer(id, await body(request)));
        }
      }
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
        if (id) await service.waitForImages(id);
        await traces.flush();
        if (parts.length === 2) {
          const limit = Number(url.searchParams.get('limit') ?? 50);
          if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw badRequest('Set limit between 1 and 200.');
          const kind = url.searchParams.get('kind');
          if (kind && !['do', 'extract'].includes(kind)) throw badRequest('Set kind to do or extract.');
          return send(response, 200, { runs: store.list(limit, kind) });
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
          return send(response, 200, data, screenshot.endsWith('.jpg') ? 'image/jpeg' : 'image/png');
        }
      }
      if (method === 'GET' && name === 'sites') {
        await traces.flush();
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
  directory, port = defaultPort, maxSessions = defaultMaxSessions,
  model = true, modelUrl, ask, cloudVerification = model && !ask, verify = cloudVerification ? verifyWithOpus : undefined, resolveEntry, sessionIdleMs, migrate = true,
  admitNavigation = robotsAdmission(), navigationDiagnostics = false, navigationReplay, sampleExtraction, startModel,
  approvalFixtures = false, approvalTtlMs, proposalHoldMs,
  browser = playwrightBrowser, socketPath, hosted = false, taskWallMs, taskModelLimit, taskPressure, reserveTaskDocument, offlineLocationResponses,
} = {}) {
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535) throw Error('Port must be between 0 and 65535.');
  if (!Number.isSafeInteger(maxSessions) || maxSessions < 1) throw Error('maxSessions must be a positive integer.');
  directory ??= await defaultDirectory();
  await swapReady();
  const tokenPath = join(directory, 'token');
  const token = await readOrCreateToken(tokenPath);
  const approverTokenPath = join(directory, 'approver-token');
  const approverToken = await readOrCreateToken(approverTokenPath);
  const pairingTokenPath = join(directory, 'pairing-token');
  const pairingToken = await readOrCreateToken(pairingTokenPath);
  if (approverToken === token || approverToken === pairingToken) throw Error('Use a distinct approver credential.');
  const binder = localBinder(directory, { model, modelUrl, start: startModel, injected: Boolean(ask) });
  const traces = await startTraceWriter(directory, migrate);
  let store;
  let pool;
  let service;
  let tasks;
  let fixtures;
  const fixtureRegistry = () => fixtures;
  const server = createServer();
  const offlineLocations = offlineLocationResponses && (url => locationResponses(url, offlineLocationResponses)
    .map(([url, body]) => ({ url, body })));
  const extension = hosted ? undefined : extensionBrowser(server, pairingToken, offlineLocations);
  const listenPort = () => socketPath ? port : server.address().port;
  const active = new Set();
  let stopping = false;
  try {
    store = openStore(directory, { migrate: false, recover: false });
    pool = await browserPool(await browser(), maxSessions, extension);
    service = createService({ directory, pool, store, traces, ask: ask ?? binder.ask, verify, resolveEntry, sessionIdleMs,
      admitNavigation, navigationDiagnostics, navigationReplay, sampleExtraction, fixtureRegistry, approvalTtlMs, proposalHoldMs,
      hosted, proposalLimit: Math.min(maxHeldProposals, maxSessions - 1) });
    warmNavigation();
    if (!hosted) tasks = createTasks({ directory, store, service, admit: admitNavigation, reserveDocument: reserveTaskDocument,
      ask: ask ?? (binder.ask && (async (prompt, schema, signal) => {
        await binder.warm?.();
        signal?.throwIfAborted();
        return binder.ask(prompt, schema, signal);
      })), concurrency: maxSessions, wallMs: taskWallMs, modelLimit: taskModelLimit, pressure: taskPressure });
    const route = routes({ service, store, directory, token, approverToken, listenPort, traces, binder, fixtureRegistry, tasks });
    server.on('request', (request, response) => {
      let url;
      try { url = new URL(request.url, 'http://127.0.0.1'); } catch {}
      const path = url?.pathname.replace(/\/+/g, '/').replace(/\/$/, '').replace(
        /^\/v1(?:\/[^/]+)?(?=\/|$)/i, prefix => prefix.toLowerCase()) || (url && '/');
      if (path === '/v1/submit') {
        request.resume();
        return send(response, 403, { error: { code: 'submit_disabled', message: 'Submitting a form requires human approval. This route is disabled.' } });
      }
      if (stopping) return send(response, 503, { error: { code: 'server_closing', message: 'The service is closing.' } });
      const running = path === '/extension/pair' && extension ?
        extension.pairingPage(request, response, listenPort()) : route(request, response, url, path);
      active.add(running);
      running.finally(() => active.delete(running)).catch(() => {});
    });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      if (socketPath) server.listen(socketPath, resolve);
      else server.listen(port, '127.0.0.1', resolve);
    });
    if (approvalFixtures) fixtures = approvalFixtureRoutes(`http://127.0.0.1:${server.address().port}`, approvalFixtures);
  } catch (error) {
    extension?.close();
    await tasks?.close();
    await pool?.close();
    store?.close();
    await traces.close();
    throw error;
  }
  let closing;
  const modelReady = binder.warm?.() ?? Promise.resolve();
  return {
    url: `http://127.0.0.1:${listenPort()}`,
    tokenPath,
    pairingTokenPath,
    approverTokenPath,
    modelReady,
    service,
    fixtures: fixtures && { writes: fixtures.writes },
    close() {
      closing ??= (async () => {
        stopping = true;
        const stopped = new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
        try {
          await Promise.allSettled(active);
          await tasks?.close();
          await service.close();
          await Promise.all([pool.close(), binder.stop?.()]);
          await Promise.all([service.flushImages(), service.waitForVerification()]);
        } finally {
          extension?.close();
          await Promise.all([stopped, traces.close()]);
        }
      })().finally(() => store.close());
      return closing;
    },
  };
}
