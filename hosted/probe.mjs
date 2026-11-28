import assert from 'node:assert/strict';
import { createSocket } from 'node:dgram';
import { readFile } from 'node:fs/promises';
import { request } from 'node:http';
import { createConnection } from 'node:net';
import { networkInterfaces } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { pause, swapReady, unavailable } from '../src/timing.mjs';
import { openEgress } from './network.mjs';

export const probes = ['image', 'beacon', 'websocket', 'webtransport', 'dns-prefetch', 'prefetch', 'preconnect',
  'iframe', 'worker', 'pagehide', 'turn-tcp', 'turn-udp'];

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const host = process.argv[2];
  const directTcp = await new Promise(resolve => {
    const socket = createConnection({ host, port: 3478 });
    socket.on('error', error => resolve(error.code));
    socket.on('connect', () => resolve('connected'));
    socket.setTimeout(1000, () => { resolve('timeout'); socket.destroy(); });
  });
  const datagram = port => new Promise(resolve => {
    const socket = createSocket('udp4');
    socket.on('error', error => { resolve(error.code); socket.close(); });
    socket.send('fixture-canary', port, host, error => { resolve(error?.code ?? 'sent'); socket.close(); });
  });
  const [directUdp, directDns] = await Promise.all([datagram(3478), datagram(53)]);
  const interfaces = Object.keys(networkInterfaces());
  assert.deepEqual(interfaces, ['lo']);
  assert.equal(directTcp, 'ENETUNREACH');
  assert.equal(directUdp, 'ENETUNREACH');
  assert.equal(directDns, 'ENETUNREACH');
  const routes = process.platform === 'linux'
    ? await readFile('/proc/net/route', 'utf8').then(text => text.trim().split('\n'), () => unavailable)
    : unavailable;
  console.log(JSON.stringify({ interfaces, uid: process.getuid?.() ?? unavailable, directTcp, directUdp, directDns, routes }));

  const browser = await chromium.launch();
  try {
    for (const probe of probes) {
      await swapReady();
      const egress = await openEgress();
      const context = await browser.newContext({ proxy: egress.proxy });
      try {
        const page = await context.newPage();
        const url = 'https://fixture.test:8443/test-' + probe;
        await egress.browse(url);
        const response = await page.goto(url, { timeout: 10000 });
        assert.equal(response.status(), 200, response.ok() ? undefined : (await response.text()).slice(0, 400));
        await egress.freeze();
        await egress.write();
        await page.locator('input').fill('Taylor');
        assert.equal(await page.locator('html').getAttribute('data-attempted'), probe);
        if (probe === 'turn-tcp') {
          const status = await new Promise((resolve, reject) => {
            const check = request(egress.proxy.server, { method: 'CONNECT', path: 'receiver.test:3478' });
            check.on('connect', (response, socket) => { resolve(response.statusCode); socket.destroy(); });
            check.on('error', reject);
            check.end();
          });
          assert.equal(status, 403);
        }
        await pause(450);
        await page.goto('about:blank');
        await pause(500);
        console.log(JSON.stringify({ probe, session: egress.id, status: response.status() }));
      } finally {
        await context.close();
        await egress.close();
      }
    }
  } finally {
    await browser.close();
  }
}
