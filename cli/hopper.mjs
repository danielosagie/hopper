#!/usr/bin/env node
import { hopperEnv } from '../src/env.mjs';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { createHopperClient } from '../sdk/index.mjs';
import { HttpError, publicError, issue } from '../server/errors.mjs';
import { defaultDirectory, port } from '../server/config.mjs';
import { browserShellUsage, idPattern, isBrowserShellCommand } from './browser-shell.mjs';

const usage = `Usage
  hopper
${browserShellUsage({ singleStep: process.env.HOPPER_SHELL_SINGLE_STEP === '1' })}
  hopper see <url>
  hopper act <sessionId> --intents file.json
  hopper run <goal> --url URL [--data file.json]
  hopper run <goal> --sources file.json --limit N [--data file.json]
  hopper extract <url> --schema file.json
  hopper mcp [--offline] [--port N] [--desktop windows|linux|macos]
  hopper agent --model SPEC --task TEXT [--url START]
  hopper model pull
  hopper serve [--offline] [--adapter playwright|hosted] [--port 4747] [--max-sessions N] [--no-model | --model-url URL] [--no-cloud-verification]
  hopper demo [--port 4747] [--keep-open]
  hopper view <url>
  hopper vision <url> [--steps file.json] [--learn skill.json] [--evidence dir] [--model-url URL] [--headed]
  hopper vision --replay skill.json [--evidence dir] [--model-url URL] [--headed]
  hopper fill <url> --data file.json
  hopper allow-postings <urls.json>
  hopper emit-tray <url | fixture> --item item.json
  hopper task start <task.json>
  hopper task get <id>
  hopper task answer <id> <answers.json>
  hopper runs [--limit N]

The offline browser shell starts a local daemon on Linux and keeps its browser
session until you close it. Run hopper <command> --help for command details.
HOPPER_HOME sets the state directory. HOPPER_URL sets the service client address.
By default Hopper uses rules and cached mappings. Optional models can help with
unfamiliar field bindings. A loopback model can also interpret new page layouts
and navigation goals. The browser still checks every action and value.`;

const modelFlags = { port: { type: 'string' }, offline: { type: 'boolean' }, model: { type: 'string' },
  'no-model': { type: 'boolean' }, 'model-url': { type: 'string' } };

async function jsonFile(path) {
  if (path === undefined) return;
  try { return JSON.parse(await readFile(path, 'utf8')); }
  catch { throw new HttpError(400, 'input_file', 'Hopper could not read the JSON file ' + path + '.'); }
}

async function localToken() {
  try { return (await readFile(join(await defaultDirectory(), 'token'), 'utf8')).trim(); }
  catch { throw new HttpError(400, 'state_access', 'Hopper could not read the local token.',
    { fix: 'Start hopper serve and check the token file path it prints.' }); }
}

function cliError(error) {
  if (error.fix) return issue(error.code, error.message, error.fix);
  if (error instanceof HttpError) return publicError(error);
  if (error.code === 'EADDRINUSE') return issue('address_in_use', 'The Hopper port is already in use.');
  if (['EACCES', 'EPERM', 'EROFS', 'ENOSPC'].includes(error.code)) return issue('state_access', 'Hopper could not access its state.');
  const message = error.message === usage ? 'Check the Hopper command and arguments.' : error.message;
  return issue('cli_usage', message);
}

function printFailure(error) {
  console.error(error.code + ': ' + error.message + '\nFix: ' + error.fix);
  process.exitCode = 1;
}

async function main() {
  const [command = 'serve', ...args] = process.argv.slice(2);
  if (command === '--help' || command === '-h') return console.log(usage);
  const legacyFill = command === 'fill' && (!idPattern.test(args[0] ?? '') || args.length !== 2) &&
    args.some(arg => arg === '--data' || arg.startsWith('--data='));
  if (isBrowserShellCommand(command) && !legacyFill) {
    const { runBrowserShell } = await import('./browser-shell-transport.mjs');
    return runBrowserShell(command, args);
  }
  if (command === 'model' && args.length === 1 && args[0] === 'pull') {
    const { pullModel } = await import('./model.mjs');
    console.log(await pullModel());
    return;
  }
  if (command === 'agent') {
    const { values } = parseArgs({ args, options: {
      model: { type: 'string' }, task: { type: 'string' }, url: { type: 'string' },
    } });
    const { runAgentCommand } = await import('./agent.mjs');
    const result = await runAgentCommand(values);
    console.log(JSON.stringify(result, null, 2));
    if (result.status !== 'completed') process.exitCode = 1;
    return;
  }
  if (command === 'mcp') {
    const { values } = parseArgs({ args, options: { ...modelFlags, desktop: { type: 'string' },
      'desktop-app': { type: 'string' }, 'desktop-container': { type: 'string' },
      'desktop-mode': { type: 'string' }, 'desktop-vision': { type: 'string' } } });
    const { mcp } = await import('./mcp.mjs');
    await mcp(values);
    return;
  }
  if (['see', 'act', 'run', 'extract'].includes(command)) {
    const { positionals, values } = parseArgs({ args, allowPositionals: true, options: {
      url: { type: 'string' }, session: { type: 'string' }, data: { type: 'string' }, intents: { type: 'string' },
      schema: { type: 'string' }, sources: { type: 'string' }, limit: { type: 'string' },
    } });
    if ((values.session && ['see', 'extract'].includes(command) ? 0 : 1) !== positionals.length ||
        command === 'act' && !values.intents || command === 'extract' && !values.schema) throw Error(usage);
    const { connect } = await import('./runtime.mjs');
    const { api } = await connect();
    const source = values.session ? { sessionId: values.session } : positionals[0];
    const result = command === 'see' ? await api.see(source) :
      command === 'act' ? await api.act(positionals[0], await jsonFile(values.intents)) :
      command === 'extract' ? await api.extract(source, await jsonFile(values.schema)) :
      await api.run(positionals[0], { url: values.url, data: await jsonFile(values.data), sources: await jsonFile(values.sources),
        limit: values.limit === undefined ? undefined : Number(values.limit) });
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) printFailure(result.error);
    return;
  }
  if (command === 'vision') {
    const { runVision } = await import('./vision.mjs');
    await runVision(args);
    return;
  }
  if (command === 'emit-tray') {
    const { positionals, values } = parseArgs({ args, allowPositionals: true, options: { item: { type: 'string' } } });
    if (positionals.length !== 1 || !values.item) throw Error(usage);
    const { emitTray } = await import('../integrations/tray/emit.mjs');
    const result = await emitTray(positionals[0], await jsonFile(values.item));
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  if (command === 'allow-postings') {
    if (args.length !== 1) throw Error(usage);
    if (!process.stdin.isTTY || !process.stdout.isTTY) throw Error('Open a terminal to confirm the posting list.');
    const { postingEntries, writePostings } = await import('../server/posting-allowlist.mjs');
    const { createInterface } = await import('node:readline/promises');
    const input = await jsonFile(args[0]);
    const postings = postingEntries(input);
    for (const { url, submitEndpoint } of postings) {
      console.log(url);
      if (submitEndpoint) console.log('  Submit to ' + submitEndpoint);
    }
    const terminal = createInterface({ input: process.stdin, output: process.stdout });
    try {
      const typed = await terminal.question('Type the URL count to replace the posting allowlist. ');
      if (typed !== String(postings.length)) throw Error('The URL count did not match. The posting list was not saved.');
      await writePostings(await defaultDirectory(), input);
      console.log('Saved the posting allowlist.');
    } finally { terminal.close(); }
    return;
  }
  if (command === 'serve') {
    const { values } = parseArgs({ args, options: {
      adapter: { type: 'string' }, port: { type: 'string' }, 'max-sessions': { type: 'string' }, 'no-model': { type: 'boolean' },
      ...modelFlags, 'no-cloud-verification': { type: 'boolean' }, 'offline-locations': { type: 'string' },
    } });
    if (values['no-model'] && values['model-url']) throw Error('Choose either --no-model or --model-url.');
    if (values.adapter && !['playwright', 'hosted'].includes(values.adapter)) throw Error('Set adapter to playwright or hosted.');
    if (values.adapter === 'hosted' && values['offline-locations']) throw Error('Offline locations are for the extension adapter.');
    const offlineLocationResponses = values['offline-locations'] && await jsonFile(values['offline-locations']);
    if (values.adapter === 'hosted' && values.offline) throw Error('Use the local adapter with --offline.');
    const { modelOptions, openService } = await import('./runtime.mjs');
    const starting = openService({
      port: values.port === undefined ? port : Number(values.port),
      maxSessions: values['max-sessions'] === undefined ? undefined : Number(values['max-sessions']),
      offlineLocationResponses,
      ...modelOptions(values), cloudVerification: hopperEnv('HOPPER_CLOUD_VERIFY') === '1' && !values['no-model'] && !values['no-cloud-verification'],
    }, { offline: values.offline, hosted: values.adapter === 'hosted' });
    let stopping = false;
    const stop = () => {
      stopping = true;
      starting.then(server => server.close()).catch(error => { printFailure(cliError(error)); });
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
    const stop = () => server.close().catch(error => { printFailure(cliError(error)); });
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
    const token = await localToken();
    const baseUrl = hopperEnv('HOPPER_URL');
    const { tasks } = createHopperClient({ baseUrl, token });
    const result = operation === 'start' ? await tasks.start(await jsonFile(id)) :
      operation === 'get' ? await tasks.get(id) : await tasks.answer(id, await jsonFile(file));
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  const options = command === 'fill' ? { data: { type: 'string' } } :
    command === 'runs' ? { limit: { type: 'string' } } : {};
  const { positionals, values } = parseArgs({ args, allowPositionals: true, options });
  if (!['view', 'fill', 'runs'].includes(command) || positionals.length !== (command === 'runs' ? 0 : 1) ||
    command === 'fill' && !values.data) throw Error(usage);
  const token = await localToken();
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
    const result = command === 'fill' ? await client.fill(positionals[0], await jsonFile(values.data)) :
      await client.runs.list({ limit: values.limit });
    console.log(JSON.stringify(result, null, 2));
  }
}

main().catch(error => { printFailure(cliError(error)); });
