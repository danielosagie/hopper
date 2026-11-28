# Quickstart

Use Node.js 22.13 or later. Install from this private checkout with `npm install -g --install-links .`. The public unscoped npm name belongs to another project. Hopper downloads Playwright Chromium on first start. On Linux, run `npx playwright install-deps chromium` if Chromium reports missing system libraries.

Run the offline walkthrough. It extracts a listing, opens a job application, fills both steps, and replays the fill from cache.

```bash
hopper demo --port 0
```

For individual calls, start the offline server as shown in the [README](../README.md#quickstart). Open the printed loopback URL and enter the token from the printed token file. The **Runs** tab shows the compiled page, screenshots, read-backs, and submit boundary. Keep the service open while reviewing. Use `HOPPER_HOME` for an isolated state directory and `HOPPER_URL` when connecting to a different port.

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
