import { EventEmitter } from 'node:events';
import { WebSocketServer } from 'ws';
import { authorized } from './auth.mjs';
import { cdpTarget } from './cdp-target.mjs';
import { HttpError } from './errors.mjs';

function bridge(socket) {
  let sequence = 0;
  const pending = new Map();
  const events = new EventEmitter();
  socket.on('error', () => socket.terminate());
  socket.on('close', () => {
    for (const finish of pending.values()) finish(Error('Extension disconnected'));
  });
  socket.on('message', bytes => {
    let message;
    try { message = JSON.parse(bytes); } catch { return socket.close(1003); }
    if (!message || typeof message !== 'object') return socket.close(1003);
    const { id, result, error, method, params, sessionId } = message;
    if (method === 'ping') socket.send('{"method":"pong"}');
    else if (typeof method === 'string') events.emit(`${sessionId ?? ''}:${method}`, params);
    else pending.get(id)?.(error ? Error(error) : null, result);
  });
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
      socket.send(JSON.stringify({ id, op, ...details }), error => { if (error) finish(error); });
    });
  }

  function channel(sessionId) {
    const listeners = [];
    const children = new Map();
    const on = (method, listener) => {
      const key = `${sessionId ?? ''}:${method}`;
      listeners.push([key, listener]);
      events.on(key, listener);
    };
    const cdp = {
      send: (method, params) => call('cdp', { method, params, sessionId }),
      on,
      autoAttach: () => cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true,
        flatten: true, filter: [{ type: 'iframe' }, { exclude: true }] }),
      children(attach, detach) {
        on('Target.attachedToTarget', ({ sessionId, targetInfo }) => {
          const child = channel(sessionId);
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

export function extensionBrowser(server, token) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 32 * 1024 * 1024 });
  let connection;
  let occupied = false;
  let retiring;
  server.on('upgrade', (request, socket, head) => {
    const port = server.address().port;
    const protocols = request.headers['sec-websocket-protocol']?.split(/,\s*/);
    if (request.url !== '/v1/extension' || request.headers.host !== `127.0.0.1:${port}` ||
        !/^chrome-extension:\/\/[a-p]{32}$/.test(request.headers.origin ?? '') ||
        protocols?.length !== 2 || protocols[0] !== 'fc-cdp-v1' || !authorized(`Bearer ${protocols[1]}`, token)) {
      return socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
    }
    if (connection) return socket.end('HTTP/1.1 409 Conflict\r\nConnection: close\r\n\r\n');
    wss.handleUpgrade(request, socket, head, ws => {
      connection = bridge(ws);
      ws.once('close', () => { connection = undefined; });
    });
  });
  return {
    async createTarget() {
      await retiring?.catch(() => {});
      const peer = connection;
      if (!peer) throw new HttpError(503, 'extension_unpaired', 'Pair the browser extension with this service.');
      if (occupied) throw new HttpError(429, 'extension_busy', 'The browser extension has one working tab.');
      occupied = true;
      const root = peer.channel();
      let closing;
      const close = () => closing ??= peer.call('close').finally(() => {
        root.dispose();
        occupied = false;
      });
      try {
        await peer.call('open');
        const target = await cdpTarget(root, { close });
        target.retire = disposal => {
          retiring = disposal;
          disposal.finally(() => { if (retiring === disposal) retiring = undefined; }).catch(() => {});
        };
        return target;
      } catch (error) {
        await close().catch(() => {});
        throw error;
      }
    },
    close() {
      connection?.socket.terminate();
      wss.close();
    },
  };
}
