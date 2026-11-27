import { EventEmitter } from 'node:events';
import { WebSocketServer } from 'ws';
import { realpathSync } from 'node:fs';
import { frameCodec, nonce, protocol, sign, validNonce, verify } from '../extension/pairing.js';
import { cdpTarget } from './cdp-target.mjs';
import { HttpError } from './errors.mjs';
import { browserProfile } from './browser-profile.mjs';

function bridge(socket, codec) {
  let sequence = 0;
  const pending = new Map();
  const events = new EventEmitter();
  socket.on('error', () => socket.terminate());
  socket.on('close', () => {
    for (const finish of pending.values()) finish(Error('Extension disconnected'));
  });
  const send = (message, failed = () => socket.terminate()) =>
    codec.send(message, frame => socket.send(frame, error => { if (error) failed(error); }), failed);
  socket.on('message', bytes => codec.receive(bytes, ({ id, result, error, errorCode, method, params, slot = 0, sessionId, ping }) => {
    if (method === 'ping') send({ method: 'pong', ping });
    else if (typeof method === 'string') events.emit(`${slot}:${sessionId ?? ''}:${method}`, params);
    else {
      const failure = errorCode === 'extension_browsing' ?
        new HttpError(409, errorCode, 'Turn off browse mode before starting a run.') : error ? Error(error) : null;
      pending.get(id)?.(failure, result);
    }
  }, () => socket.close(1003)));
  function call(op, details = {}) {
    if (socket.readyState !== socket.OPEN) return Promise.reject(Error('Extension disconnected'));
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
      pending.set(id, finish);
      send({ id, op, ...details }, finish);
    });
  }

  function channel(slot, sessionId, profile) {
    const listeners = [];
    const children = new Map();
    const on = (method, listener) => {
      const key = `${slot}:${sessionId ?? ''}:${method}`;
      listeners.push([key, listener]);
      events.on(key, listener);
    };
    const cdp = {
      send: (method, params) => call('cdp', { method, params, slot, sessionId }),
      callNode: (backendNodeId, executionContextId, fn, args) => {
        const operation = () => call('node', { slot, sessionId, params: { backendNodeId, executionContextId, fn, args } });
        return profile ? profile.measure(fn.includes('validateDispatch') ? 'Isolated dispatch check and action' : 'Node read or action', operation) : operation();
      },
      nodeListeners: backendNodeId => {
        const operation = () => call('listeners', { slot, sessionId, params: { backendNodeId } });
        return profile ? profile.measure('Node listeners', operation) : operation();
      },
      on,
      autoAttach: () => cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true,
        flatten: true, filter: [{ type: 'iframe' }, { exclude: true }] }),
      children(attach, detach) {
        on('Target.attachedToTarget', ({ sessionId, targetInfo }) => {
          const child = channel(slot, sessionId, profile);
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
  let connection;
  const occupied = new Set();
  server.on('upgrade', (request, socket, head) => {
    const port = server.address().port;
    const protocols = request.headers['sec-websocket-protocol']?.split(/,\s*/);
    if (request.url !== '/v1/extension' || request.headers.host !== `127.0.0.1:${port}` ||
        !/^chrome-extension:\/\/[a-p]{32}$/.test(request.headers.origin ?? '') ||
        protocols?.length !== 1 || protocols[0] !== protocol) {
      return socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
    }
    if (connection) return socket.end('HTTP/1.1 409 Conflict\r\nConnection: close\r\n\r\n');
    wss.handleUpgrade(request, socket, head, ws => {
      const service = nonce();
      let client;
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
          if (state === 'hello' && message.method === 'hello' && validNonce(message.client)) {
            state = 'signing';
            client = message.client;
            const proof = await sign(token, 'service', client, service, fixtureRoot);
            state = 'authenticate';
            ws.send(JSON.stringify({ method: 'challenge', service, fixtureRoot, proof }));
          } else if (state === 'authenticate' && message.method === 'authenticate') {
            state = 'verifying';
            if (!await verify(token, message.proof, 'extension', client, service, fixtureRoot) ||
                ws.readyState !== ws.OPEN || connection) return ws.close(1008);
            clearTimeout(timer);
            ws.off('message', authenticate);
            const codec = frameCodec(token, client, service, fixtureRoot, 'service');
            connection = bridge(ws, codec);
            codec.send({ method: 'ready' }, frame => ws.send(frame), () => ws.terminate());
          } else ws.close(1008);
        } catch { ws.close(1008); }
      }
      ws.on('message', authenticate);
    });
  });
  return {
    async createTarget({ fixture } = {}) {
      const peer = connection;
      if (!peer) throw new HttpError(503, 'extension_unpaired', 'Pair the browser extension with this service.');
      const slot = fixture ? 1 : 0;
      if (occupied.has(slot)) throw new HttpError(429, 'extension_busy', 'The browser extension tab is in use.');
      occupied.add(slot);
      const profile = browserProfile();
      const root = peer.channel(slot, undefined, profile);
      const call = (op, params) => {
        const operation = () => peer.call(op, { ...params, slot });
        return profile ? profile.measure('Extension ' + op, operation) : operation();
      };
      let closing;
      const close = () => closing ??= call('close').finally(() => {
        root.dispose();
        occupied.delete(slot);
      });
      try {
        const opened = await call('open', { profile: Boolean(profile) });
        if (profile && opened?.profile) Object.assign(profile.rows, opened.profile);
        return await cdpTarget(root, { close, profile, freeze: () => call('freeze'), teardown: () => call('teardown'),
          clear: () => call('clear'), shared: true, offlineLocations,
          fixtureAction: fixture && (params => call('fixture', { params })) });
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
