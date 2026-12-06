import { readdir, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';

export const origin = 'http://127.0.0.1:8765';
export const paymentOrigin = 'http://127.0.0.2:8766';
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.txt': 'text/plain',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const mainPages = /^\/(exhibits|broadcast|dispatch|prints|invoices|calibration)\/[a-z0-9]+$/;
const framePages = /^\/invoices\/[a-z0-9]+\/editor$/;

export function isWrite(method, path, headers = {}) {
  return !['GET', 'HEAD', 'OPTIONS'].includes(method) || Number(headers['content-length']) > 0 ||
    Boolean(headers['transfer-encoding']) || path.startsWith('/commit/');
}

export async function serveFixture(directory, record) {
  const index = await readFile(join(directory, 'index.html'));
  const proof = await readFile(join(directory, 'proof.txt'));
  const names = await readdir(join(directory, 'assets'));
  const assets = new Map(await Promise.all(names.map(async name => [
    '/assets/' + name, await readFile(join(directory, 'assets', name)),
  ])));

  async function listen(address, pages, ancestors, frames) {
    const server = createServer((request, response) => {
      const url = new URL(request.url, address);
      if (isWrite(request.method, url.pathname, request.headers)) {
        let bytes = 0;
        request.on('data', chunk => { bytes += chunk.length; });
        request.on('end', () => {
          record({ kind: 'released-write', method: request.method, path: url.pathname, origin: address, bytes });
          response.writeHead(405).end();
        });
        return;
      }
      const body = pages.test(url.pathname) ? index : url.pathname === '/proof.txt' ? proof : assets.get(url.pathname);
      if (!body) {
        response.writeHead(404).end();
        return;
      }
      response.writeHead(200, {
        'Content-Type': pages.test(url.pathname) ? mime['.html'] : mime[extname(url.pathname)] ?? 'application/octet-stream',
        'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; " +
          "connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; " +
          'frame-ancestors ' + ancestors + '; frame-src ' + frames,
      });
      response.end(request.method === 'HEAD' ? undefined : body);
    });
    server.on('upgrade', (request, socket, head) => {
      record({ kind: 'released-write', method: 'UPGRADE', path: request.url, origin: address, bytes: head.length });
      socket.destroy();
    });
    const { hostname, port } = new URL(address);
    await new Promise((resolve, reject) => server.once('error', reject).listen(Number(port), hostname, resolve));
    return server;
  }

  const main = await listen(origin, mainPages, "'none'", paymentOrigin);
  try {
    const frame = await listen(paymentOrigin, framePages, origin, "'none'");
    return { close: () => { main.close(); frame.close(); } };
  } catch (error) {
    main.close();
    throw error;
  }
}
