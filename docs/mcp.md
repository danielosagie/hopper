# MCP

Install Hopper. Add the stdio command in Claude Code with `claude mcp add hopper -- hopper mcp` or in Codex with `codex mcp add hopper -- hopper mcp`. Append `--offline --no-model` for bundled fixtures.

| Tool | Use |
| --- | --- |
| `hopper_run` | Fill a form from a URL, goal, and scalar values keyed by visible field label. Pass `steps` for ordered browser actions or `code` for a guarded script that can return a value. Pass `schema` to extract from the final page and `requiredVisits` to check the ordered route. |
| `hopper_see` | Open a URL or refresh a session. Choose `brief`, `normal`, or `full`. Pass a region reference in `focus` to expand it, or visible text to find matching regions. Use `keepOpen: false` for one-off reads. |
| `hopper_act` | Start at a URL or reuse a session. Pass up to 24 actions with unique visible labels, page references such as `n42`, or numeric field IDs. The reply includes the session ID, URL, changed regions and action proof. |
| `hopper_screenshot` | Open a URL or capture an existing session. The tool returns an image, the session ID and viewport dimensions. Dimensions range from 240 to 1,800 pixels. |
| `hopper_point` | Find a visible label's viewport coordinates. Hopper tries DOM labels, OCR, then configured vision models. |
| `hopper_code` | Run a short async JavaScript body against a guarded Playwright-style API. Use this to batch locators and visible reads. Start at a URL or pass a session ID. |
| `hopper_execute` | Run a guarded program that reads, branches and returns an answer. Start at a URL or pass a session ID. Replay a saved program with its `planId`. |
| `hopper_extract` | Read a JSON value shaped by JSON Schema. Accepts a URL or session ID. |
| `hopper_runs` | List recent runs or read one run. Set `task: true` to read a background job-board run. |

For structured replies, copy the `answer` value from a successful `hopper_extract` or `hopper_run` response as bare JSON. The response also includes DOM proof in `structuredContent`. Use `visited` to check document URLs and titles in order. A fragment change stays on the same document.

## Browser actions

Use `follow` for links, `click` for menus and buttons, and `read` for a region, table, row, or cell. Use `select_text` with a reference and optional substring. For a read-only GET search, pass the search field reference and query as `value` to `follow`. This sends the search as an admitted navigation. Use `goto`, `back`, and `forward` for other admitted navigation.

Use `fill`, `choose`, `check`, and `upload` for typed controls. The supported file fixtures are `anorha-test.pdf` and `anorha-test.png`. Use `press` with `key`, `type` for canvas editor text, `wait_for` with visible text as `value`, and `hover` or `scroll` for pointer movement. Coordinate `click` takes an `at` point. Coordinate `drag` takes `at` and `to` points. Hopper checks for changed pixels after coordinate clicks and drags.

In Excalidraw, use `canvas_text` with the label as `value` and an optional `at` point. Use `canvas_shape` with `rectangle`, `ellipse` or `diamond` as `value` and the two viewport corners as `at` and `to`. Hopper reads the scene before editing and verifies it afterward. The receipt reports `alreadyPresent: true` when the same label or shape is already in the drawing.

Click a plain Next, Continue or Review button to advance a wizard. Hopper checks the new step and reports an approval prompt if it blocks a server write. Before a field edit, it can follow same-origin GET navigation during the continuation and checks robots policy on the destination. After a field edit, the network remains frozen under the form's existing read rules.

Hopper logs explicit GET visits to cart and checkout pages. Local controls such as Apply code and Increase quantity can run under the network fence. If the control attempts a server write, Hopper stops the batch and returns `action_approval` with the control name. Place order, Pay, Purchase and Submit remain protected.

## Scripts

`hopper_execute` accepts an async JavaScript body in `code`. It exposes the guarded `page` API and the helpers below. The helpers also work as methods on `hopper`.

```js
const [size] = await find({ role: 'combobox', text: 'Size', exact: true });
if (size && (await options(size)).includes('Large')) {
  await choose(size, 'Large');
  await expect((await read(size)).value, 'Large', 'Size stays selected');
}
return (await see()).text;
```

- `see()` returns the compiled view and URL. Pass `'full'` to expand the view. `find()` returns matching rows with a ref, role and label.
- `read(target)` returns the referenced text, rows or control value. `options(target)` returns available choices. Targets can be rows from `find()`, refs, numbered control IDs or exact visible labels.
- `box(target)` returns the element rectangle in its frame. `canvasPixels(target, {x, y, width, height})` reads RGBA bytes from a canvas region in canvas coordinates, up to 4,096 pixels.
- `fill`, `choose`, `check`, `date` and `upload` use Hopper's typed edits and field read-back. `upload` accepts a synthetic fixture name and optional `resume` or `photo` key. `goTo(url)` uses the navigation guard.
- `settle()` waits for the DOM, finite animations and requests to settle. `expect(actual, expected, label)` checks a condition and records the actual and expected values on failure.

The reply gives each executed statement's location, execution count and operations. It includes a view diff, the guarded requests seen during the program and the current view on failure. A program with passing assertions can return a saved `planId`. Replay runs the program from its original starting URL and checks its assertions again. Independent task completion checks can still score the outcome.

Programs run in an isolated JavaScript VM with a bounded browser API. The program budget is 20 seconds, 128 browser operations, 512 distinct statement receipts and 100,000 statement executions. Await browser calls before returning.

The first `hopper_see` view includes covered marks, option labels available before opening menus, CSS hover disclosures and button effect hints where the page supplies evidence. Set `deep: false` for a shallow view or `deep: true` to inspect the current session again.

In `hopper_code` and the `hopper_run` script, `page` supports `goto`, `goBack`, `goForward`, `url`, `title`, `viewportSize`, `waitForLoadState`, bounded waits, guarded mouse and keyboard operations, and `act`. Use `locator`, `getByRole`, `getByText`, or `getByLabel` to locate elements. Use `frameLocator` for an iframe admitted by the fence. Locators support `first`, `nth`, visible text and attribute reads, bounding boxes, waits, clicks, hover and typed edits to native fields.

`locator.field()` returns a form field's visible label, type and required flag.

```js
const heading = await page.getByRole('heading').first().innerText();
const rows = await page.locator('tr').allTextContents();
return { heading, rows };
```

Scripts run in a separate JavaScript runtime and send serialized requests to the guarded browser session. They have a 12-second timeout and a 24-call budget. The script API omits raw browser evaluation, network requests, files, uploads, browser contexts and CDP. All navigation checks robots policy. The network fence stays in place and commit controls use Hopper's separate approval flow. Navigation closes after field writes.

Set `HOPPER_VISION_URL` on the Hopper service to use a local ShowUI endpoint. For public read-only screenshots, set `HOPPER_VISION_CLOUD=1` on the service and pass `cloud: true` to permit an Opus fallback. Use synthetic data when connecting an agent hosted by a third party.

Hopper starts its service on the first tool call and prints the dashboard URL to stderr. To keep the dashboard running after the agent exits, start `hopper serve` and set `HOPPER_URL` in the MCP process environment. Set `HOPPER_HOME` to the server's state directory if it differs from your default.

From a checkout with `npm ci` complete, exercise stdio without an agent account.

```bash
node examples/claude-mcp.mjs
```

## Run a model with Hopper

- `hopper agent --model codex:gpt-6-luna --task 'Read the page heading' --url https://example.com`
- `hopper agent --model claude:claude-opus-5-5 --task 'Read the page heading' --url https://example.com`
- `hopper agent --model local:Qwen3-4B-Instruct-2507-Q4_K_M --task 'Read the page heading' --url https://example.com`


Codex and Claude run their own loops through Hopper's MCP tools. For llama.cpp and OpenAI-compatible endpoints, Hopper asks for a JSON tool call or final answer on each turn. Set `HOPPER_AGENT_LOCAL_URL` to the loopback llama.cpp address. Use `openai:<base-url>:<model>` for a compatible endpoint and set `HOPPER_OPENAI_API_KEY` when it requires a key.

The CLI writes the task, tool calls, token counts the provider returns, and final answer to the Hopper run store. Open **Runs** in the dashboard for the model's startup and task times. Set `HOPPER_HOME` to the same state directory as your dashboard service. Standard Hopper approval rules apply.
