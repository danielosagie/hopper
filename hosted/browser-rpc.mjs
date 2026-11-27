import { randomUUID } from 'node:crypto';
import { Agent, createServer, request } from 'node:http';
import { Actor } from '../src/act.mjs';
import { bindingFields } from '../src/bind.mjs';
import { infer } from '../src/infer.mjs';
import { cityLocation, onNode, readControl } from '../src/prove.mjs';
import { readFiles } from '../extension/file-policy.js';
import { describeUrl, operation, validateIntents } from '../server/engine.mjs';

const ref = node => node && node.frame + ':' + node.backend;
const compile = (snapshot, registry, entry) => infer(snapshot, registry, {
  focus: ['greenhouse', 'lever', 'ashby'].includes(entry.family),
});

async function json(stream, limit) {
  let size = 0;
  const chunks = [];
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > limit) throw Error('Hosted browser message is too large.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks));
}

function browserTarget(target, resolveEntry, recipes) {
  let entry;
  let observed;
  let controls;
  let actor;
  const registry = new Map();
  const nodes = new Map();
  const resolve = async url => ({ ...describeUrl(url), ...await resolveEntry?.(url) });
  const snapshot = async listeners => {
    observed = await target.snapshot(listeners);
    controls = compile(observed, registry, entry);
    nodes.clear();
    for (const node of observed.nodes) nodes.set(ref(node), node);
    return controls;
  };
  const setEntry = current => {
    entry = current;
    actor = new Actor(entry, recipes, () => snapshot(false));
    actor.nativePickerClicks = target.nativePickerClicks;
    actor.optionReads = target.optionReads;
    actor.recordValue = target.recordValue;
    actor.recordOptionQuery = target.recordOptionQuery;
  };
  const readNavigation = async url => {
    const landing = await target.readNavigation(url);
    setEntry(await resolve(landing.url));
    return landing;
  };
  return {
    navigate: async url => {
      setEntry(await resolve(url));
      return target.navigate(entry);
    },
    startNavigation: () => target.startNavigation({ resolve: resolveEntry, admit: null }),
    readNavigation,
    async followNavigation({ op, href, node: key }, query) {
      if (op === 'link') return readNavigation(href);
      const node = nodes.get(key);
      if (!node || !['search', 'menu'].includes(op)) throw Error('Unknown hosted navigation intent.');
      const landing = await target.followNavigation({ op, node }, query);
      setEntry(await resolve(landing.url));
      return landing;
    },
    continueStep: ({ from, to, label }) => target.continueStep({ from, to, label }),
    navigationSizes: () => target.navigationSizes(),
    inspectGate: () => target.inspectGate(),
    async snapshot(listeners) {
      await snapshot(listeners);
      return { capture: observed.capture, registry: [...registry], nodes: observed.nodes.map(
        ({ session, parent, children, ...node }) => node) };
    },
    async read(key, kind) {
      const node = nodes.get(key);
      if (!node || !['control', 'files'].includes(kind)) throw Error('Unknown hosted read.');
      return onNode(node, kind === 'control' ? readControl : readFiles);
    },
    async act({ op, node, key, value, location }) {
      const field = bindingFields(entry, controls, observed.nodes, {}).fields.find(item => ref(item.node) === node);
      if (!field || operation(field) !== op) throw Error('Hosted intent does not match a live control.');
      validateIntents([{ op, id: field.id, key, value }]);
      actor.data = key === 'city' && typeof location === 'string' ? { location } : undefined;
      let result, error;
      try { result = await actor.execute(field, key, value, controls); }
      catch (cause) { error = cause.message; }
      return { result, error, picker: actor.pickers.get(field.id) };
    },
    async screenshot() { return (await target.screenshot()).toString('base64'); },
    audit: () => (target.navigationAudit ?? target.audit)(),
    async close() {
      await target.close();
      return (target.navigationAudit ?? target.audit)();
    },
  };
}

export async function listenBrowser(socketPath, browser, { resolveEntry, limit }) {
  const targets = new Map();
  const recipes = new Map();
  const server = createServer(async (incoming, response) => {
    try {
      if (incoming.method !== 'POST' || incoming.url !== '/browser') throw Error('Unknown hosted browser route.');
      const { id, op, args } = await json(incoming, 256 * 1024);
      if (!Array.isArray(args)) throw Error('Invalid hosted browser request.');
      let value;
      if (op === 'open') {
        if (targets.size >= limit) throw Error('Hosted browser has no free targets.');
        const key = randomUUID();
        const open = Promise.resolve().then(async () => browserTarget(args[0] === 'form'
          ? await browser.createTarget() : await browser.createNavigationTarget({ continuations: args[0] === 'continuations' }),
        resolveEntry, recipes));
        targets.set(key, open);
        try { await open; } catch (error) { targets.delete(key); throw error; }
        value = key;
      } else {
        const methods = await targets.get(id);
        if (!methods || !Object.hasOwn(methods, op)) throw Error('Unknown hosted target operation.');
        try { value = await methods[op](...args); }
        finally { if (op === 'close') targets.delete(id); }
      }
      response.end(JSON.stringify({ value }));
    } catch (error) {
      response.writeHead(400).end(JSON.stringify({ error: error.message }));
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(socketPath, resolve);
  });
  return async () => {
    server.close();
    await browser.close();
  };
}

export function connectBrowser(socketPath) {
  const agent = new Agent({ keepAlive: true, maxSockets: 16 });
  function call(id, op, ...args) {
    return new Promise((resolve, reject) => {
      const body = JSON.stringify({ id, op, args });
      const connection = request({ socketPath, path: '/browser', method: 'POST', agent,
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } }, response => {
        json(response, 64 * 1024 * 1024).then(({ value, error }) => {
          if (error || response.statusCode !== 200) reject(Error(error ?? 'Hosted browser request failed.'));
          else resolve(value);
        }, reject);
      });
      connection.setTimeout(90000, () => connection.destroy(Error('Hosted browser timed out.')));
      connection.on('error', reject);
      connection.end(body);
    });
  }
  function restore({ nodes, capture, registry }, send) {
    const indices = new Map(nodes.map(node => [node.frame + ':' + node.index, node]));
    for (const node of nodes) node.children = [];
    for (const node of nodes) {
      node.parent = indices.get(node.frame + ':' + node.parentIndex);
      node.parent?.children.push(node);
      node.session = {
        callNode: (_backend, world, source, args) => {
          const kind = source === readControl.toString() ? 'control' : source === readFiles.toString() ? 'files' : undefined;
          if (!kind || world !== undefined || args.length) throw Error('Hosted target allows only typed read-back.');
          return send('read', ref(node), kind);
        },
      };
    }
    return { nodes, capture, registry };
  }
  const targets = new Set();
  async function open(kind) {
    const id = await call(undefined, 'open', kind);
    const send = (op, ...args) => call(id, op, ...args);
    let closed;
    const audit = () => closed ?? send('audit');
    const close = () => closed ??= send('close').finally(() => targets.delete(close));
    targets.add(close);
    return {
      navigate: ({ url }) => send('navigate', url),
      startNavigation: () => send('startNavigation'),
      readNavigation: url => send('readNavigation', url),
      followNavigation: ({ op, href, node }, query) => send('followNavigation', { op, href, node: ref(node) }, query),
      continueStep: ({ from, to, label }) => send('continueStep', { from, to, label }),
      navigationSizes: () => send('navigationSizes'),
      inspectGate: () => send('inspectGate'),
      snapshot: async listeners => restore(await send('snapshot', listeners), send),
      screenshot: async () => Buffer.from(await send('screenshot'), 'base64'),
      audit, navigationAudit: audit, close,
      createActor(recipes) {
        return {
          pickers: new Map(),
          async execute(field, key, value) {
            const op = operation(field);
            const reply = await send('act', { op, node: ref(field.node), key,
              value: op === 'check' && typeof value !== 'boolean' ? /^yes$/i.test(value) : value,
              location: key === 'city' ? cityLocation(value, this.data) : undefined });
            if (reply.picker) this.pickers.set(field.id, reply.picker);
            if (reply.error) throw Error(reply.error);
            if (reply.result.recipe) recipes.set(reply.result.recipe.family, reply.result.recipe);
            return reply.result;
          },
        };
      },
    };
  }
  return {
    createTarget: () => open('form'),
    createNavigationTarget: ({ continuations }) => open(continuations ? 'continuations' : 'navigation'),
    async close() {
      try { await Promise.allSettled([...targets].map(close => close())); }
      finally { agent.destroy(); }
    },
  };
}
