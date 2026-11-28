import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { robotsAdmission } from '../../src/robots.mjs';
import { origin } from './tasks.mjs';

export const apps = {
  excalidraw: { source: 'https://excalidraw.com', mirror: 'http://127.0.0.3:8765' },
  photopea: { source: 'https://www.photopea.com', mirror: 'http://127.0.0.4:8765' },
};
const staticPages = [
  ['https://books.toscrape.com', '/books', '/catalogue/a-light-in-the-attic_1000/index.html'],
  ['https://quotes.toscrape.com', '/quotes', '/', '/page/2/', '/page/3/'],
  ['https://jsonplaceholder.typicode.com', '/api-docs', '/', '/guide/'],
];
const hash = value => createHash('sha256').update(value).digest('hex');
export const replayKey = url => url.origin + url.pathname + url.search;
const textType = /^(text\/|application\/(javascript|json|xml))/i;

export function staticPage(html, prefix, path) {
  let tabs = '';
  if (prefix === '/api-docs') {
    tabs = /\/\/ Tabs\s*([\s\S]*?)\/\/ Copy buttons:/.exec(html)?.[1];
    if (!tabs) throw Error('The JSONPlaceholder guide tab script was absent.');
  }
  html = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/\b(href|src)="\/(?!\/)/g, '$1="' + prefix + '/');
  if (prefix === '/api-docs' && path === '/') html = html.replace('href="#guide"', 'href="/api-docs/guide/"');
  return tabs ? html.replace('</body>', '<script>' + tabs + '</script></body>') : html;
}

export async function photopeaCertificate(directory) {
  const key = join(directory, 'photopea.key');
  const cert = join(directory, 'photopea.crt');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '30',
    '-subj', '/CN=www.photopea.com', '-addext', 'subjectAltName=DNS:www.photopea.com',
    '-keyout', key, '-out', cert], { stdio: 'ignore' });
}

export async function capture(directory, browserPath) {
  await mkdir(directory, { recursive: true });
  await photopeaCertificate(directory);
  const resources = {};
  const robots = [];
  const admit = robotsAdmission({ record: ({ url, status, text }) => robots.push({ url, status, policySha256: text && hash(text) }) });
  async function save(url, source, type, body) {
    const sha256 = hash(body);
    await writeFile(join(directory, sha256), body);
    resources[url] = { source, type, sha256, bytes: Buffer.byteLength(body) };
  }
  for (const [source, prefix, ...paths] of staticPages) {
    for (const path of paths) {
      const url = source + path;
      await admit(url);
      const upstream = prefix === '/api-docs' && path === '/guide/' ? source + '/' : url;
      const response = await fetch(upstream, { redirect: 'error', signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw Error('Capture failed: ' + response.status + ' ' + url);
      const html = staticPage(await response.text(), prefix, path);
      await save(origin + prefix + path, upstream, 'text/html; charset=utf-8', html);
    }
  }
  const photopeaDomains = apps.photopea.source + '/papi/doms.json';
  await admit(photopeaDomains);
  const domains = await fetch(photopeaDomains, { redirect: 'error', signal: AbortSignal.timeout(15000) });
  if (!domains.ok) throw Error('Photopea domain configuration capture failed: ' + domains.status);
  await save(apps.photopea.mirror + '/papi/doms.json', photopeaDomains, 'application/json', Buffer.from(await domains.arrayBuffer()));

  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: browserPath });
  try {
    for (const [name, { source, mirror }] of Object.entries(apps)) {
      const context = await browser.newContext({ serviceWorkers: 'block' });
      await context.routeWebSocket('**/*', socket => socket.close());
      await context.route('**/*', async route => {
        const request = route.request();
        const target = new URL(request.url());
        if (target.origin !== source || request.method() !== 'GET' || request.postData() ||
            (name === 'photopea' && target.pathname.startsWith('/papi/') && target.pathname !== '/papi/doms.json')) {
          await route.abort();
          return;
        }
        try {
          await admit(target.href);
          const response = await route.fetch({ maxRedirects: 0, timeout: 12000 });
          if (response.ok()) {
            const type = response.headers()['content-type'] ?? 'application/octet-stream';
            const body = await response.body();
            const local = mirror + target.pathname + target.search;
            await save(local, target.href, type, textType.test(type)
              ? body.toString().replaceAll(source, mirror) : body);
          }
          await route.fulfill({ response });
        } catch {
          await route.abort().catch(() => {});
        }
      });
      const page = await context.newPage();
      await page.goto(source + (name === 'photopea' ? '/#%7B%7D' : ''), { waitUntil: 'domcontentloaded', timeout: 30000 });
      if (name === 'excalidraw') await page.locator('canvas').first().waitFor({ timeout: 25000 }).catch(() => {});
      else await page.locator('canvas').first().waitFor({ state: 'attached', timeout: 20000 }).catch(() => {});
      await page.waitForTimeout(2000);
      await context.close();
      if (!resources[mirror + '/']) throw Error('Missing app entry: ' + name);
    }
  } finally {
    await browser.close();
  }
  const manifest = { capturedAt: new Date().toISOString(), robots, resources: Object.fromEntries(Object.entries(resources).sort()) };
  await writeFile(join(directory, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}

export async function openReplay(directory) {
  const manifest = JSON.parse(await readFile(join(directory, 'manifest.json'), 'utf8'));
  return async url => {
    const key = url.origin === apps.photopea.mirror && url.pathname === '/editor' ? apps.photopea.mirror + '/' : replayKey(url);
    const item = manifest.resources[key];
    if (!item) return;
    const body = await readFile(join(directory, item.sha256));
    if (hash(body) !== item.sha256) throw Error('Replay checksum mismatch: ' + key);
    return { type: item.type, body };
  };
}

if (process.argv[1] === new URL(import.meta.url).pathname) await capture(process.argv[2], process.argv[3]);
