import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { startServer } from '../server/index.mjs';

const [directory, waitForKill] = process.argv.slice(2);
const service = await startServer({ directory, port: 0, model: false, maxSessions: 2,
  async ask(prompt, schema) {
    const properties = Object.entries(schema.properties);
    if (properties.every(([, value]) => value.type === 'integer')) {
      return { bindings: Object.fromEntries(properties.map(([key]) => [key, 6])) };
    }
    if (waitForKill === 'yes' && prompt.includes('Exact beta preference')) {
      await writeFile(join(directory, 'paused'), 'beta');
      await new Promise(() => {});
    }
    return { bindings: Object.fromEntries(properties.map(([key, value]) => [key, value.enum[0]])) };
  },
});
process.on('SIGTERM', () => service.close());
console.log(service.url);
