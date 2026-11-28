import { createServer } from 'node:http';
import { once } from 'node:events';
import { withService } from './hopper.mjs';

const pages = {
  '/board': '<title>Jobs at Example</title><h1>Open roles</h1>' +
    '<a href="/jobs/alpha">Software Engineer Alpha</a><a href="/jobs/beta">Software Engineer Beta</a>',
  '/robots.txt': 'User-agent: *\nAllow: /\n',
};

export async function withJobBoard(fn) {
  const posted = [];
  const site = createServer((request, response) => {
    if (request.method !== 'GET') {
      posted.push(request.url);
      return response.writeHead(405).end();
    }
    const form = /^\/jobs\/(alpha|beta)$/.test(request.url) &&
      '<form method="post"><label>First name <input name="firstName" required></label>' +
      '<label>Email <input name="email" type="email" required></label><button type="submit">Submit application</button></form>';
    const body = pages[request.url] ?? form;
    response.writeHead(body ? 200 : 404, {
      'Content-Type': request.url === '/robots.txt' ? 'text/plain' : 'text/html',
    }).end(body || '');
  });
  try {
    site.listen(0, '127.0.0.1');
    await once(site, 'listening');
    const origin = 'http://127.0.0.1:' + site.address().port;
    const admitNavigation = url => {
      if (new URL(url).origin !== origin) throw Error('Only the loopback job board fixture is open.');
    };
    const result = await withService({ server: { admitNavigation } }, client => fn(client, origin + '/board'));
    if (posted.length) throw Error('The fixture received a write.');
    return result;
  } finally {
    site.close();
    site.closeAllConnections();
    await once(site, 'close');
  }
}
