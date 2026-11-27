import { execFileSync } from 'node:child_process';
import { createSocket } from 'node:dgram';
import { readFileSync, copyFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { createServer as tcpServer } from 'node:net';
import { networkInterfaces } from 'node:os';

const cert = '/tmp/fixture-cert.pem';
const key = '/tmp/fixture-key.pem';
const address = Object.values(networkInterfaces()).flat().find(entry => !entry.internal && entry.family === 'IPv4').address;
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=fixture.test',
  '-addext', 'subjectAltName=DNS:fixture.test,DNS:receiver.test', '-out', cert, '-keyout', key], { stdio: 'ignore' });
const html = readFileSync(new URL('fixture.html', import.meta.url));
const script = readFileSync(new URL('fixture-probes.js', import.meta.url));
const server = createServer({ cert: readFileSync(cert), key: readFileSync(key) }, (request, response) => {
  const path = new URL(request.url, 'https://fixture.test').pathname;
  console.log(JSON.stringify({ transport: 'https', path, method: request.method }));
  if (path.startsWith('/test-')) {
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html);
  } else if (path === '/fixture-probes.js') {
    response.writeHead(200, { 'Content-Type': 'application/javascript' }).end(script);
  } else if (path === '/worker-fixture.js') {
    response.writeHead(200, { 'Content-Type': 'application/javascript' }).end('self.addEventListener("activate", () => {});');
  } else {
    response.writeHead(204).end();
  }
});
server.on('upgrade', (request, socket) => {
  console.log(JSON.stringify({ transport: 'https-upgrade', path: request.url }));
  socket.destroy();
});
const tcp = tcpServer(socket => {
  console.log(JSON.stringify({ transport: 'tcp', port: 3478 }));
  socket.destroy();
}).listen(3478, address);
const udp = createSocket('udp4');
udp.on('message', () => console.log(JSON.stringify({ transport: 'udp', port: 3478 })));
udp.bind(3478, address);
server.listen(8443, address, () => copyFileSync(cert, '/run/fc/fixture-ca.pem'));
process.on('SIGTERM', () => { server.close(); tcp.close(); udp.close(); });
