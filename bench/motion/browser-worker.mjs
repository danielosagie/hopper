import { launch } from '../../server/browser-adapter.mjs';
import { motionBrowser } from '../../server/motion-browser.mjs';
import { motionExecutor } from '../../src/motion.mjs';
import { development } from './development.mjs';

const heldOut = await import('./held-out.mjs').then(module => module.tasks).catch(error => {
  if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
  return [];
});
const browser = await launch(['--disable-gpu']);
let port;
let executor;
process.send({ ready: true });

process.on('message', async ({ id, method, args }) => {
  try {
    let value;
    if (method === 'open') {
      if (port) throw Error('Close the current browser episode first.');
      const task = [...development, ...heldOut].find(task => task.id === args.task);
      if (!task?.setup) throw Error('Unknown browser motion fixture.');
      port = await motionBrowser(browser, { ...args, task });
      executor = motionExecutor(port, args);
    } else if (method === 'close') {
      try { value = await port?.close(); } finally { port = executor = undefined; }
    } else if (method === 'shutdown') {
      await browser.close();
      process.disconnect();
      return;
    } else if (['act', 'observe'].includes(method)) value = await executor[method](args);
    else if (['answer', 'check', 'start', 'frame', 'cadence', 'point', 'beginAction', 'input', 'mutations', 'animations', 'pending', 'pixels'].includes(method)) {
      value = await port[method](args);
    } else throw Error('Unknown motion worker operation.');
    process.send({ id, value });
  } catch (error) {
    process.send({ id, error: error.message });
  }
});
process.on('disconnect', () => browser.close().finally(() => process.exit()));
