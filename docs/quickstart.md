# Quickstart

Use Node.js 22.13 or later. The [README](../README.md#quickstart) has the install-and-start command and configurations for Claude Code and Codex. To use the `hopper` command directly, install it on your PATH.

```bash setup
NODE_DISABLE_COMPILE_CACHE=1 npm install -g git+https://github.com/danielosagie/hopper.git#master
```

Hopper downloads managed Chromium on first start. On Linux, if Chromium reports missing system libraries, run `npm exec --package=playwright@1.60.0 -- playwright install-deps chromium`.

## Model endpoints

```bash setup
hopper agent --model local:MODEL --offline --url https://fixture.invalid/dispatch \
  'Find the serial number for Field Compass.'
```

| Model selector | Configuration |
| --- | --- |
| `openai:MODEL` | Uses `https://api.openai.com/v1` by default. Set `HOPPER_AGENT_OPENAI_URL` to a Chat Completions base URL and `HOPPER_OPENAI_API_KEY` if that endpoint needs a key. OpenAI's default endpoint also accepts `OPENAI_API_KEY`. |
| `anthropic:MODEL` | Set `ANTHROPIC_API_KEY`. The default is `https://api.anthropic.com/v1`. Set `ANTHROPIC_BASE_URL` for a compatible Messages endpoint. |
| `local:MODEL` | Start `llama-server` and set `HOPPER_AGENT_LOCAL_URL` to its loopback base URL. The default is `http://127.0.0.1:8080`. Use `HOPPER_AGENT_LOCAL_KEY` if you set a server key. |
| `codex:MODEL` or `claude:MODEL` | Install and sign in to Codex or Claude Code. Hopper passes its browser tools to the client over MCP. |

Use the model name advertised by your endpoint. For example, start llama.cpp with `llama-server -m model.gguf --alias local-model --host 127.0.0.1 --port 8080`, then select `local:local-model`. Use `--headed` on `hopper agent` or `hopper mcp` to open the managed browser on a desktop.

Each agent run records its tool calls, final answer, timings and any completion or approval status in Hopper's run store. Open **Runs** in `hopper serve` to inspect them.

## Dashboard and SDK examples

From a source checkout, install Hopper on your PATH.

```bash install
npm install -g --install-links .
```

Run the offline walkthrough. It extracts a listing, opens a job application, fills both steps, and replays the fill from cache.

```bash
hopper demo --port 0
```

For individual calls, start the offline service.

```bash serve
hopper serve --offline --no-model
```

Open the printed loopback URL and enter the token from the printed token file. The **Runs** tab shows the compiled page, screenshots, read-backs, and submit boundary. Keep the service open while reviewing. Use `HOPPER_HOME` for an isolated state directory and `HOPPER_URL` when connecting to a different port.

```bash
hopper see https://fixture.invalid/wizard
hopper run 'Open the first Engineer job at this company, fill the application with this profile, stop before submit.' \
  --url https://jobs.lever.co/f8-fixture --data examples/lib/profile.json
```

From a checkout with `npm ci` complete, run an example without starting a separate server.

```bash
node examples/extract-product.mjs
node examples/fill-dry.mjs
```

Most examples accept `--live URL`. The JavaScript and Python API examples connect to your running service in live mode. Start it without `--offline`, pass a permitted URL, and review the task scope before sending profile data.

| Example | Result |
| --- | --- |
| [Extract a product page](../examples/extract-product.mjs) | Title, price, and condition with source nodes. |
| [Fill a form dry](../examples/fill-dry.mjs) | One title edit and proof. |
| [Fill a multi-step form](../examples/multi-step.mjs) | Field proof through the submit boundary. |
| [Navigate a job board](../examples/navigate-jobs.mjs) | Links followed to the application. |
| [Run a long apply task](../examples/long-apply.mjs) | Background queue progress and two dry applications. |
| [Read a map search](../examples/map-leads.mjs) | A CSV of visible labels with URLs and proof. |
| [Click a canvas marker](../examples/canvas-action.mjs) | A click at fixture coordinates verified by status text. |
| [Call MCP from Claude Code](../examples/claude-mcp.mjs) | A listing price from a tool call. |
| [Use the Python SDK](../examples/python-sdk.py) | A listing price and the node proof. |
| [Attach to a tab](../examples/attach-tab.mjs) | A signed-in fixture read through the Chromium extension. |

See [modes](modes.md) for the attach rehearsal's Linux requirements. Install the Python SDK as described in the [API guide](api.md#python).
