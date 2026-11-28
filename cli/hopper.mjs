#!/usr/bin/env node
import { hopperEnv } from '../src/env.mjs';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { createHopperClient } from '../sdk/index.mjs';
import { defaultDirectory, port } from '../server/config.mjs';

const usage = `Usage
  hopper serve [--adapter playwright|hosted] [--port 4747] [--max-sessions N] [--no-model | --model-url URL] [--no-cloud-verification]
  hopper demo [--port 4747] [--keep-open]
  hopper view <url>
  hopper vision <url> [--steps file.json] [--learn skill.json] [--evidence dir] [--model-url URL] [--headed]
  hopper vision --replay skill.json [--evidence dir] [--model-url URL] [--headed]
  hopper fill <url> --data file.json
  hopper emit-tray <url | fixture> --item item.json
  hopper task start <task.json>
  hopper task get <id>
  hopper task answer <id> <answers.json>
  hopper runs [--limit N]

HOPPER_HOME sets the state directory. HOPPER_URL sets the client address.`;

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (!command || command === '--help') return console.log(usage);
  if (command === 'vision') {
    const { runVision } = await import('./vision.mjs');
    await runVision(args);
    return;
  }
  if (command === 'emit-tray') {
    const { positionals, values } = parseArgs({ args, allowPositionals: true, options: { item: { type: 'string' } } });
    if (positionals.length !== 1 || !values.item) throw Error(usage);
    const { emitTray } = await import('../integrations/tray/emit.mjs');
    const result = await emitTray(positionals[0], JSON.parse(await readFile(values.item, 'utf8')));
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  if (command === 'serve') {
    const { values } = parseArgs({ args, options: {
      adapter: { type: 'string' }, port: { type: 'string' }, 'max-sessions': { type: 'string' }, 'no-model': { type: 'boolean' },
      'model-url': { type: 'string' }, 'no-cloud-verification': { type: 'boolean' }, 'offline-locations': { type: 'string' },
    } });
    if (values['no-model'] && values['model-url']) throw Error('Choose either --no-model or --model-url.');
    if (values.adapter && !['playwright', 'hosted'].includes(values.adapter)) throw Error('Set adapter to playwright or hosted.');
    if (values.adapter === 'hosted' && values['offline-locations']) throw Error('Offline locations are for the extension adapter.');
    const offlineLocationResponses = values['offline-locations'] && JSON.parse(await readFile(values['offline-locations'], 'utf8'));
    const { startServer } = values.adapter === 'hosted' ? await import('../hosted/serve.mjs') : await import('../server/index.mjs');
    const starting = startServer({
      port: values.port === undefined ? port : Number(values.port),
      maxSessions: values['max-sessions'] === undefined ? undefined : Number(values['max-sessions']),
      offlineLocationResponses,
      model: !values['no-model'], cloudVerification: !values['no-model'] && !values['no-cloud-verification'], modelUrl: values['model-url'],
    });
    let stopping = false;
    const stop = () => {
      stopping = true;
      starting.then(server => server.close()).catch(error => { console.error(error.message); process.exitCode = 1; });
    };
    process.once('SIGTERM', stop);
    process.once('SIGINT', stop);
    const server = await starting;
    await server.modelReady;
    if (stopping) return;
    console.log('Hopper is listening at ' + server.url);
    console.log('Token file ' + server.tokenPath);
    console.log('Approver credential file ' + server.approverTokenPath);
    return;
  }
  if (command === 'demo') {
    const { values } = parseArgs({ args, options: { port: { type: 'string' }, 'keep-open': { type: 'boolean' } } });
    const { openDemo, runDemo } = await import('./demo.mjs');
    const server = await openDemo(join(await defaultDirectory(), 'demos'), values.port === undefined ? port : Number(values.port));
    const stop = () => server.close().catch(error => { console.error(error.message); process.exitCode = 1; });
    process.once('SIGTERM', stop);
    process.once('SIGINT', stop);
    let complete = false;
    try {
      console.log('Dashboard ' + server.url + '/#runs');
      console.log('Token file ' + server.tokenPath);
      await runDemo(server, ({ step, timing, modelCalls, link }) => {
        console.log(`${step}  ${timing.ms} ms  ${modelCalls} model call${modelCalls === 1 ? '' : 's'}  ${link}`);
      });
      complete = true;
      if (values['keep-open']) console.log('Press Ctrl-C to stop the demo service.');
      else console.log('Run data saved in ' + dirname(server.tokenPath));
    } finally {
      if (!complete || !values['keep-open']) await server.close();
    }
    return;
  }

  if (command === 'task') {
    const [operation, id, file] = args;
    if (!id || !['start', 'get', 'answer'].includes(operation) || (operation === 'answer') !== Boolean(file) ||
        args.length !== (file ? 3 : 2)) throw Error(usage);
    const token = (await readFile(join(await defaultDirectory(), 'token'), 'utf8')).trim();
    const baseUrl = hopperEnv('HOPPER_URL');
    const { tasks } = createHopperClient({ baseUrl, token });
    const json = async path => JSON.parse(await readFile(path, 'utf8'));
    const result = operation === 'start' ? await tasks.start(await json(id)) :
      operation === 'get' ? await tasks.get(id) : await tasks.answer(id, await json(file));
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  const options = command === 'fill' ? { data: { type: 'string' } } :
    command === 'runs' ? { limit: { type: 'string' } } : {};
  const { positionals, values } = parseArgs({ args, allowPositionals: true, options });
  if (!['view', 'fill', 'runs'].includes(command) || positionals.length !== (command === 'runs' ? 0 : 1) ||
    command === 'fill' && !values.data) throw Error(usage);
  const token = (await readFile(join(await defaultDirectory(), 'token'), 'utf8')).trim();
  const client = createHopperClient({ baseUrl: hopperEnv('HOPPER_URL'), token });
  if (command === 'view') {
    const session = await client.session(positionals[0]);
    try {
      console.log(session.initialView.text);
      if (session.initialView.gate) console.error(session.initialView.gate);
    } finally {
      await session.close().catch(error => { if (error.status !== 404) throw error; });
    }
  } else {
    const result = command === 'fill' ? await client.fill(positionals[0], JSON.parse(await readFile(values.data, 'utf8'))) :
      await client.runs.list({ limit: values.limit });
    console.log(JSON.stringify(result, null, 2));
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
