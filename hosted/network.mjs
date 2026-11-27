import { randomUUID } from 'node:crypto';
import { createConnection, createServer } from 'node:net';
import { createInterface } from 'node:readline';

const transport = '/run/fc/egress.sock';
const control = '/run/fc/control.sock';

async function command(id, action, fields) {
  const socket = createConnection(control);
  socket.setTimeout(12000, () => socket.destroy(Error('Proxy control timed out.')));
  const lines = createInterface({ input: socket, crlfDelay: Infinity });
  socket.write(JSON.stringify({ id, action, ...fields }) + '\n');
  try {
    for await (const line of lines) {
      const reply = JSON.parse(line);
      if (!reply.ok) throw Error('Proxy rejected the session transition ' + action + '.');
      return reply.result;
    }
    throw Error('Proxy control closed.');
  } finally {
    lines.close();
    socket.destroy();
  }
}

export async function openEgress() {
  const id = randomUUID();
  await command(id, 'open');
  const clients = new Set();
  const relay = createServer(client => {
    const proxy = createConnection(transport);
    clients.add(client);
    proxy.write(id);
    client.on('error', () => proxy.destroy());
    proxy.on('error', () => client.destroy());
    client.on('close', () => { clients.delete(client); proxy.destroy(); });
    proxy.on('close', () => client.destroy());
    client.pipe(proxy).pipe(client);
  });
  let closed;
  const close = () => closed ??= (async () => {
    for (const client of clients) client.destroy();
    relay.close();
    await command(id, 'close');
  })();
  try {
    await new Promise((done, fail) => {
      relay.once('error', fail);
      relay.listen(0, '127.0.0.1', done);
    });
    return {
      id,
      proxy: { server: 'http://127.0.0.1:' + relay.address().port, bypass: '<-loopback>' },
      async browse(url) {
        if (!await command(id, 'browse', { url })) throw Error('Proxy refused the document under its destination or robots policy.');
      },
      freeze: () => command(id, 'freeze'),
      write: () => command(id, 'write'),
      grant: query => command(id, 'grant', { query }),
      revoke: () => command(id, 'revoke'),
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
