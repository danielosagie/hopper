import { EventEmitter } from 'node:events';
import { WebSocketServer } from 'ws';
import { realpathSync } from 'node:fs';
import { frameCodec, nonce, protocol, sign, validNonce, verify } from '../extension/pairing.js';
import { cdpTarget } from './cdp-target.mjs';
import { HttpError } from './errors.mjs';
import { browserProfile } from './browser-profile.mjs';
import { enrollmentProtocol } from '../extension/enrollment.js';
import { extensionEnrollment } from './extension-enrollment.mjs';
import { attachedOptionFetcher } from './attached-options.mjs';

const errorStatuses = new Map([
  ['extension_browsing', 409], ['extension_attach_missing', 409], ['extension_attach_url', 409],
  ['extension_attach_fixture', 409], ['extension_busy', 429],
]);
const disconnected = lease => lease ? new HttpError(409, 'extension_attach_missing', 'The attachment disconnected from Hopper.') :
  Error('Extension disconnected');

function bridge(socket, codec) {
  let sequence = 0;
  const pending = new Map();
  const events = new EventEmitter();
  socket.on('error', () => socket.terminate());
  socket.on('close', () => {
    for (const { finish, lease } of pending.values()) finish(disconnected(lease));
  });
  const send = (message, failed = () => socket.terminate()) =>
    codec.send(message, frame => socket.send(frame, error => { if (error) failed(error); }), failed);
  socket.on('message', bytes => codec.receive(bytes, ({ id, result, error, errorCode, method, params, slot = 0, sessionId, ping, lease }) => {
    if (method === 'ping') send({ method: 'pong', ping });
    else if (typeof method === 'string') events.emit(`${slot}:${lease ?? ''}:${sessionId ?? ''}:${method}`, params);
    else {
      const status = errorStatuses.get(errorCode);
      const failure = status ? new HttpError(status, errorCode, error) : error ? Error(error) : null;
      pending.get(id)?.finish(failure, result);
    }
  }, () => socket.close(1003)));
  function call(op, details = {}) {
    if (socket.readyState !== socket.OPEN) return Promise.reject(disconnected(details.lease));
    const id = ++sequence;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        finish(Error(`Extension timed out during ${details.method ?? op}`));
        socket.terminate();
      }, 15000).unref();
      function finish(error, result) {
        clearTimeout(timeout);
        pending.delete(id);
        if (error) reject(error);
        else resolve(result);
      }
      pending.set(id, { finish, lease: details.lease });
      send({ id, op, ...details }, finish);
    });
  }

  function channel(slot, sessionId, profile, lease) {
    const listeners = [];
    const children = new Map();
    const on = (method, listener) => {
      const key = `${slot}:${lease ?? ''}:${sessionId ?? ''}:${method}`;
      listeners.push([key, listener]);
      events.on(key, listener);
    };
    const cdp = {
      send: (method, params) => call('cdp', { method, params, slot, sessionId, lease }),
      callNode: (backendNodeId, executionContextId, fn, args) => {
        const operation = () => call('node', { slot, sessionId, lease, params: { backendNodeId, executionContextId, fn, args } });
        return profile ? profile.measure(fn.includes('validateDispatch') ? 'Isolated dispatch check and action' : 'Node read or action', operation) : operation();
      },
      nodeListeners: backendNodeId => {
        const operation = () => call('listeners', { slot, sessionId, lease, params: { backendNodeId } });
        return profile ? profile.measure('Node listeners', operation) : operation();
      },
      on,
      autoAttach: () => cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true,
        flatten: true, filter: [{ type: 'iframe' }, { exclude: true }] }),
      children(attach, detach) {
        on('Target.attachedToTarget', ({ sessionId, targetInfo }) => {
          const child = channel(slot, sessionId, profile, lease);
          children.set(sessionId, child);
          attach(child, targetInfo);
        });
        on('Target.detachedFromTarget', ({ sessionId }) => {
          const child = children.get(sessionId);
          if (!child) return;
          children.delete(sessionId);
          child.dispose();
          detach(child);
        });
      },
      dispose() {
        for (const [key, listener] of listeners) events.off(key, listener);
        for (const child of children.values()) child.dispose();
        children.clear();
      },
    };
    return cdp;
  }
  return { call, channel, socket };
}

export function extensionBrowser(server, token, offlineLocations) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 32 * 1024 * 1024 });
  const fixtureRoot = realpathSync(new URL('../fixtures', import.meta.url));
  const enrollment = extensionEnrollment(token, fixtureRoot);
  const fetchOption = attachedOptionFetcher();
  let connection;
  const occupied = new Map();
  server.on('upgrade', (request, socket, head) => {
    const port = server.address().port;
    const protocols = request.headers['sec-websocket-protocol']?.split(/,\s*/);
    if (request.url !== '/v1/extension' || request.headers.host !== `127.0.0.1:${port}` ||
        !/^chrome-extension:\/\/[a-p]{32}$/.test(request.headers.origin ?? '') ||
        protocols?.length !== 1 || ![protocol, enrollmentProtocol].includes(protocols[0])) {
      return socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
    }
    if (protocols[0] === enrollmentProtocol) return wss.handleUpgrade(request, socket, head, ws => {
      ws.on('error', () => ws.terminate());
      enrollment.enroll(ws);
    });
    if (connection) return socket.end('HTTP/1.1 409 Conflict\r\nConnection: close\r\n\r\n');
    wss.handleUpgrade(request, socket, head, ws => {
      const service = nonce();
      let client;
      let secret;
      let state = 'hello';
      const timer = setTimeout(() => ws.terminate(), 3000).unref();
      ws.on('error', () => ws.terminate());
      ws.once('close', () => {
        clearTimeout(timer);
        if (connection?.socket === ws) connection = undefined;
      });
      async function authenticate(bytes) {
        try {
          const message = JSON.parse(bytes);
          if (state === 'hello' && message.method === 'hello' && validNonce(message.client) &&
              (message.pairId === undefined || validNonce(message.pairId))) {
            state = 'signing';
            client = message.client;
            secret = message.pairId ? await enrollment.credential(message.pairId) : token;
            const proof = await sign(secret, 'service', client, service, fixtureRoot);
            state = 'authenticate';
            ws.send(JSON.stringify({ method: 'challenge', service, fixtureRoot, proof }));
          } else if (state === 'authenticate' && message.method === 'authenticate') {
            state = 'verifying';
            if (!await verify(secret, message.proof, 'extension', client, service, fixtureRoot) ||
                ws.readyState !== ws.OPEN || connection) return ws.close(1008);
            clearTimeout(timer);
            ws.off('message', authenticate);
            const codec = frameCodec(secret, client, service, fixtureRoot, 'service');
            connection = bridge(ws, codec);
            codec.send({ method: 'ready' }, frame => ws.send(frame), () => ws.terminate());
          } else ws.close(1008);
        } catch { ws.close(1008); }
      }
      ws.on('message', authenticate);
    });
  });
  return {
    pairingPage: enrollment.approval,
    async createTarget({ fixture, url } = {}) {
      const peer = connection;
      if (!peer) throw new HttpError(503, 'extension_unpaired', 'Pair the browser extension with this service.');
      const slot = fixture ? 1 : 0;
      if (occupied.has(slot)) throw new HttpError(429, 'extension_busy', 'The browser extension tab is in use.');
      const reservation = {};
      occupied.set(slot, reservation);
      const profile = browserProfile();
      let root;
      let lease;
      const attachment = new AbortController();
      const release = () => {
        attachment.abort();
        peer.socket.off('close', release);
        root?.dispose();
        if (occupied.get(slot) === reservation) occupied.delete(slot);
      };
      const call = (op, params) => {
        const operation = () => peer.call(op, { ...params, slot, lease });
        return profile ? profile.measure('Extension ' + op, operation) : operation();
      };
      let closing;
      const close = () => closing ??= call('close').finally(release);
      try {
        const opened = await call('open', { profile: Boolean(profile), params: { url } });
        lease = opened?.lease;
        root = peer.channel(slot, undefined, profile, lease);
        if (lease) {
          root.on('FC.attachmentLost', release);
          peer.socket.once('close', release);
        }
        if (profile && opened?.profile) Object.assign(profile.rows, opened.profile);
        const target = await cdpTarget(root, { close, profile, freeze: () => call('freeze'), teardown: () => call('teardown'),
          clear: () => call('clear'), shared: true, offlineLocations,
          ...(lease && { fetchOption: (raw, record) => fetchOption(url, raw, { record, signal: attachment.signal }) }),
          fixtureAction: fixture && (params => call('fixture', { params })) });
        return Object.assign(target, { attached: Boolean(lease) });
      } catch (error) {
        await close().catch(() => {});
        throw error;
      }
    },
    close() {
      for (const socket of wss.clients) socket.terminate();
      wss.close();
    },
  };
}
