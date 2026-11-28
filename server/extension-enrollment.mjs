import { enrollmentBox, enrollmentCode, enrollmentKey, enrollmentSecret } from '../extension/enrollment.js';
import { nonce, sign, validNonce } from '../extension/pairing.js';

const expiresMs = 120000;

export function extensionEnrollment(token, fixtureRoot) {
  const pending = new Map();
  const credential = id => sign(token, 'enrolled-credential', id, 'local', fixtureRoot);

  function enroll(socket) {
    if (pending.size >= 4) return socket.close(1013);
    const id = nonce();
    const attempt = { socket };
    pending.set(id, attempt);
    const timer = setTimeout(() => socket.terminate(), expiresMs).unref();
    socket.once('close', () => {
      clearTimeout(timer);
      pending.delete(id);
    });
    socket.once('message', async bytes => {
      try {
        if (bytes.length > 1024) throw Error('Invalid pairing request.');
        const { key: client } = JSON.parse(bytes);
        const { key, privateKey } = await enrollmentKey();
        const secret = await enrollmentSecret(privateKey, client, client, key, id, fixtureRoot);
        attempt.code = await enrollmentCode(secret, id, fixtureRoot);
        attempt.approve = async () => {
          const box = await enrollmentBox(secret, await credential(id));
          socket.send(JSON.stringify({ method: 'approved', box }), () => socket.close());
        };
        attempt.confirmation = nonce();
        socket.send(JSON.stringify({ method: 'compare', id, key, fixtureRoot }));
      } catch {
        socket.close(1008);
      }
    });
  }

  async function approval(request, response, port) {
    const host = '127.0.0.1:' + port;
    const origin = 'http://' + host;
    const method = request.method;
    const reply = (code, html) => {
      request.resume();
      response.writeHead(code, {
        'Cache-Control': 'no-store',
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
        'Referrer-Policy': 'same-origin',
        'X-Content-Type-Options': 'nosniff',
      });
      response.end('<!doctype html><html lang="en"><meta charset="utf-8"><title>Pair Hopper</title>' +
        '<style>body{max-width:460px;margin:12vh auto;padding:20px;font:16px/1.55 system-ui,sans-serif}output{display:block;font:32px monospace;margin:16px 0;letter-spacing:.15em}</style>' +
        '<h1>Pair Hopper</h1>' + html + '</html>');
    };
    if (!port || request.headers.host !== host || !['GET', 'POST'].includes(method) ||
        method === 'POST' && request.headers.origin !== origin) {
      return reply(403, '<p>Open the pairing page from the Hopper extension.</p>');
    }
    const id = new URL(request.url, origin).searchParams.get('id');
    const attempt = validNonce(id) && pending.get(id);
    if (!attempt?.approve) return reply(404, '<p>Open a new pairing request in the Hopper extension.</p>');
    if (method === 'GET') {
      return reply(200, '<p>Check that the extension shows this code before you approve.</p>' +
        `<output aria-label="Pairing code">${attempt.code}</output><form method="post">` +
        `<input type="hidden" name="confirmation" value="${attempt.confirmation}">` +
        '<button>Approve pairing</button></form>');
    }
    let body = '';
    try {
      for await (const part of request.iterator({ destroyOnReturn: false })) {
        body += part;
        if (body.length > 256) return reply(413, '<p>Open a new pairing request.</p>');
      }
      if (new URLSearchParams(body).get('confirmation') !== attempt.confirmation || !pending.delete(id)) {
        return reply(403, '<p>Open a new pairing request in the Hopper extension.</p>');
      }
      await attempt.approve();
      return reply(200, '<p>Pairing approved. Return to the Hopper extension.</p>');
    } catch {
      return reply(400, '<p>Open a new pairing request in the Hopper extension.</p>');
    }
  }

  return { enroll, approval, credential };
}
