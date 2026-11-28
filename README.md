# Hopper

Hopper compiles a web page into text and structured controls an agent can read. It applies typed edits, checks the page after each edit, and saves proof in a local dashboard. Verified mappings can be reused on later runs.

## Install

Use Node.js 22.13 or later. From a Hopper checkout, run:

```sh
npm install -g --install-links .
hopper
```

Hopper downloads Playwright Chromium on the first start. On Linux, install missing Chromium system libraries with `npx playwright install-deps chromium`. Open the printed loopback URL and enter the token from the printed file. Run `hopper demo --port 0` for an offline walkthrough, including a two-step form that stops before submission.

From a packed copy use `npm install -g --install-links ./hopper-0.1.0.tgz`. The unscoped npm registry name belongs to another package.

## Connect an agent

After installing Hopper, add its local executable to Claude Code or Codex:

```sh
claude mcp add hopper -- hopper mcp
codex mcp add hopper -- hopper mcp
```

The MCP server starts the local browser service on its first tool call. It returns compact results with dashboard links. Pass `--offline` after `mcp` to open only bundled fixtures. Set `HOPPER_URL` to connect to a running Hopper service. [MCP tools and SDK](docs/USAGE.md#sdk-and-http-api)

## Use the SDK

```js
import { createHopper } from 'hopper';

const hopper = createHopper({ token });
const page = await hopper.see(formUrl);
if (page.ok) {
  const { sessionId, json } = page.data;
  const firstName = json.find(field => field.label === 'First name');
  if (firstName) await hopper.act(sessionId, [{ op: 'fill', id: firstName.id, value: 'Taylor' }]);
  await hopper.close(sessionId);
}
const draft = await hopper.run('Fill the application and stop before submit', {
  url: formUrl, data: { first: 'Taylor', email: 'test@example.com' }, stopAt: 'submit',
});
const price = await hopper.extract(listingUrl, {
  type: 'object', properties: { price: { type: 'number' } }, required: ['price'],
});
```

Use `run` with job-board `sources` and an application `limit` for background work that resumes after restart. The dashboard shows progress, proof and unanswered fields.

## Models

Hopper starts with rules and cached mappings. With no model it can read known page fields, apply typed edits, and follow built-in navigation rules. An unfamiliar layout or question can leave values or answers missing. A loopback llama.cpp server can also interpret unfamiliar navigation goals and extraction layouts. Hosted models only propose form bindings from labels, keys, and types. [Model setup](docs/USAGE.md#models)

## Browser adapters and safety

Headless Chromium runs in a disposable context. The extension can use a signed-in dedicated profile or attach to one open tab for a supervised run. Hosted Chromium runs behind an egress proxy in Docker. The Anorha tray runs typed intents with its own browser actor. [Adapter setup](docs/USAGE.md#browser-adapters-and-integrations) · [Architecture](docs/ARCHITECTURE.md)

Hopper checks robots.txt for agent-selected documents and bulk reads. Browser fences block public writes, and runs stop before submission. Only registered loopback fixtures can submit, with a separate approver credential and one approved click and POST. [Threat model](THREAT-MODEL.md)

Five cached extractions in the F18 measurements took a median 63 ms with zero model calls. Local ShowUI hit 13 of 20 screenshot targets at a median 0.53 seconds in F33. [System measurements](docs/reports/REPORT-F18.md#final-system-table) · [Vision measurements](docs/reports/REPORT-F33.md#grounding)
