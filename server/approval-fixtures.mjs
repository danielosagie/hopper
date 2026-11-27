import { randomUUID } from 'node:crypto';
import { request } from 'node:http';
import { fixtureEndpoint } from '../extension/fixture-policy.js';

const paths = {
  listing: {
    label: 'Publish listing',
    first: '<label>Title <input name="title" required></label><label for="description">Description</label><textarea id="description" name="description" required></textarea>',
    second: '<label>Price <input name="price" type="number" min="0" required></label><label>SKU <input name="sku"></label>',
    keys: ['title', 'description', 'price', 'sku'],
  },
  application: {
    label: 'Submit application',
    first: '<label>First name <input name="first" required></label><label>Last name <input name="last" required></label>',
    second: '<label>Email <input name="email" type="email" required></label><label>Portfolio URL <input name="website" type="url"></label>',
    keys: ['first', 'last', 'email', 'website'],
  },
};

// The service calls this only when a test enables fixtures in process.
export function approvalFixtureRoutes(origin, { script = '' } = {}) {
  const secret = randomUUID();
  const writes = [];
  const pages = new Map(Object.entries(paths).map(([name, fixture]) => {
    const url = origin + '/fixtures/approval/' + name;
    return [url, { ...fixture, url, endpoint: fixtureEndpoint(url, origin) }];
  }));
  const targets = new Map([...pages.values()].map(fixture => [fixture.endpoint, fixture]));
  return {
    page: url => pages.get(url),
    writes: () => structuredClone(writes),
    async route(request, response, url) {
      const page = pages.get(url.href);
      if (request.method === 'GET' && page) {
        response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
          'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; form-action 'self'; base-uri 'none'" });
        response.end(`<!doctype html><meta charset="utf-8"><title>${page.label}</title><main>
          <form action="${page.endpoint}" method="post">
            <section id="fixture-first"><h1>Details</h1>${page.first}<button id="fixture-next" type="button">Continue</button></section>
            <section id="fixture-second" hidden><h1>Review</h1>${page.second}
              <button id="fixture-commit" type="submit">${page.label}</button></section>
          </form></main><script>
            document.getElementById('fixture-next').onclick = () => {
              document.getElementById('fixture-first').hidden = true;
              document.getElementById('fixture-second').hidden = false;
            };
            ${script}
          </script>`);
        return true;
      }
      const target = targets.get(url.pathname);
      if (!target) return false;
      const deny = status => { request.resume(); response.writeHead(status); response.end(); return true; };
      if (request.method !== 'POST' || request.headers['x-fc-fixture'] !== secret || url.href !== origin + target.endpoint) return deny(403);
      let size = 0;
      const chunks = [];
      for await (const chunk of request.iterator({ destroyOnReturn: false })) {
        if ((size += chunk.length) > 256 * 1024) return deny(413);
        chunks.push(chunk);
      }
      const body = Buffer.concat(chunks).toString();
      const fields = [...new URLSearchParams(body)];
      if (JSON.stringify(fields.map(([name]) => name)) !== JSON.stringify(target.keys)) return deny(400);
      writes.push({ method: 'POST', url: url.href, fields });
      response.writeHead(204);
      response.end();
      return true;
    },
    // A pinned address, method and route. The browser keeps its network block throughout.
    async release(fixture, fields) {
      if (pages.get(fixture.url) !== fixture) throw Error('Unregistered fixture.');
      const url = origin + fixture.endpoint;
      const body = new URLSearchParams(fields).toString();
      return new Promise((resolve, reject) => {
        const post = request(url, { method: 'POST', agent: false, signal: AbortSignal.timeout(3000), headers: {
          'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body), 'X-FC-Fixture': secret,
        } }, response => {
          response.once('error', reject);
          response.once('end', () => resolve({ url, method: 'POST', status: response.statusCode }));
          response.resume();
        });
        post.once('error', reject);
        post.end(body);
      });
    },
  };
}
