# MCP

Use `adapter: "extension"` with `hopper_snapshot` to open an already attached tab, then pass the returned session ID to `hopper_execute` and `hopper_done`. Attached programs can read the page, edit form fields, click local controls and select approved files by basename. The attached tab stays on the current document. Rich-text formatting, dragging, hovering, coordinate actions and arbitrary key presses require a launched Hopper browser.

Install Hopper. Add the stdio command in Claude Code with `claude mcp add hopper -- hopper mcp` or in Codex with `codex mcp add hopper -- hopper mcp`. Append `--offline --no-model` for bundled fixtures.

| Tool | Use |
| --- | --- |
| `hopper_snapshot` | Open a URL or inspect a session. Read the compiled page on the first call and the diff on later calls. Use `reset: true` for a fresh view or `focus` for a region. |
| `hopper_execute` | Run guarded async JavaScript against a URL or session. The reply includes action receipts and failed assertions. Use `planId` to run a saved program. |
| `hopper_done` | Record a completion claim and check task-supplied field values, the current step or an open preview. Use the returned `done` or `unknown` verdict. |

The same calls are available as `POST /v2/snapshot`, `POST /v2/execute` and `POST /v2/done`. Pass the session ID returned by the snapshot when working on an open page.

Run `hopper mcp --legacy-tools` to list and call the earlier tools.

| Tool | Use |
| --- | --- |
| `hopper_run` | Fill a form from a URL, goal, and scalar values keyed by visible field label. Pass `steps` for ordered browser actions or `code` for a guarded script that can return a value. Pass `schema` to extract from the final page and `requiredVisits` to check the ordered route. |
| `hopper_see` | Open a URL or refresh a session. Choose `brief`, `normal`, or `full`. Pass a region reference in `focus` to expand it, or visible text to find matching regions. Use `keepOpen: false` for one-off reads. |
| `hopper_act` | Start at a URL or reuse a session. Pass up to 24 actions with unique visible labels, page references such as `n42`, or numeric field IDs. The reply includes the session ID, URL, changed regions and action proof. |
| `hopper_screenshot` | Open a URL or capture an existing session. The tool returns an image, the session ID and viewport dimensions. Dimensions range from 240 to 1,800 pixels. |
| `hopper_point` | Find a visible label's viewport coordinates. Hopper tries DOM labels, OCR, then configured vision models. |
| `hopper_code` | Run a short async JavaScript body against a guarded Playwright-style API. Use this to batch locators and visible reads. Start at a URL or pass a session ID. |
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

`hopper_execute` accepts an async JavaScript body in `code`. Use `getByRole`, `getByLabel`, `getByText`, `getByPlaceholder`, `locator` or `frameLocator` to resolve elements. Chain locators to scope a match and use `getByRef` for an explicit ref from a snapshot or error. Locators resolve when each operation runs.

```js
const size = page.getByLabel('Size');
await size.selectOption({ label: 'Large' });
await expect(size).toHaveValue('L');
return await done({ fields: [{ label: 'Size', value: 'Large' }] });
```

- Use `click`, `fill`, `check`, `uncheck`, `selectOption`, `press`, `hover` and `waitFor` on locators. Use `setInputFiles` with one basename from the private `$HOPPER_HOME/approved-files` directory and `fillRichText(bold, suffix)` on an editor. The approved directory and file need modes `0700` and `0600`.
- Programs in a launched browser also support `getByTestId`, `text=` selectors, `locator.all()`, `locator.filter({hasText, has})`, `page.waitForSelector()` and `page.waitForURL()`. Use `act(action)` and `click(labelOrRef)` as shortcuts for guarded actions.
- `page.evaluate()` and locator `evaluate()` and `evaluateAll()` read a bounded copy of visible page content inside the program sandbox. Callbacks can inspect text, basic attributes and descendants with simple CSS selectors. Use locator actions outside the callback to edit the page.
- Use `source.dragTo(destination, { placement: 'before' })` or `'after'` for two drag handles in the same sortable list. Check the resulting order in the action proof or read it with `allInnerTexts()` on the list items before leaving the step.
- `expect(locator)` supports visibility, checked state, count, text, input value and attribute assertions. Use `await expect(locator).not.toBeVisible()` for a negated assertion.
- `see()` returns the compiled view and URL. Pass `'full'` to expand the view. `find()` returns matching rows with a ref, role and label. When one result matches both the supplied role and the full label, a saved program can resolve that result again after a rename.
- `read(target)` returns the referenced text, rows or control value. `options(target)` returns available choices. Targets can be rows from `find()`, refs, numbered control IDs or exact visible labels.
- `box(target)` returns the element rectangle in its frame. `canvasPixels(target, {x, y, width, height})` reads RGBA bytes from a canvas region in canvas coordinates, up to 4,096 pixels.
- `fill`, `choose`, `check`, `date` and `upload` use Hopper's typed edits and field read-back. `upload` accepts a synthetic fixture name and optional `resume` or `photo` key. `goTo(url)` uses the navigation guard.
- `settle()` waits for the DOM, finite animations and requests to settle. `expect(actual, expected, label)` compares two values. The helpers also work as methods on `hopper`.

The reply gives each executed statement's location, execution count and operations. It includes a view diff, the guarded requests seen during the program and the current view on failure. A program with passing assertions can return a saved `planId`. Independent task completion checks can still score the outcome.

On a multi-step form, check each field while its step is visible. Use action read-back or a locator assertion to record that evidence before moving on. When you reach Review, call `done({ step: 'Review' })` if Review is visible. Pass `preview` when the task calls for an open preview and you can read its title. The verdict covers the supplied checks and the write fence. Earlier read-back records what was visible at the time.

### Replay a saved program

Supply task values in the request's `inputs` object, for example `{"size":"Large"}`. The program reads each key with `input(name)`. Hopper also turns recognized literal mutation arguments into defaults and returns their names in `inputNames`. Read changing page values in the program and use the returned data in subsequent actions.

Call `hopper_execute` with the `planId` and a fresh session or starting URL. Optional `inputs` override the saved values. Pass `rebase: true` for a revised URL on the same origin. Replay checks its assertions again. It resolves recorded targets using role, accessible name, visible label, nearby headings and sibling position. Chained locators restrict replay and repair to descendants of the current matches for their parent locators. Text reads such as `page.locator("tr").nth(i).innerText()` follow the current order of the collection. The `rebindings` field records each changed target. If there is no clear match for a saved target, Hopper stops at that operation and returns the candidates and current view.

Use direct page reads for values that change. Visibility assertions using `getByText()` keep their text match during replay. Hopper can also bind a literal field value to a unique description list entry with the same label. It looks for the entry in an earlier `see()` call or in the snapshot taken after the preceding browser action revealed the value. A matching literal in the program's return value uses the same binding. Replay reads the current entry at the recorded step and stops if the entry is missing or ambiguous. An explicit input override takes precedence.

Set `repair: true` to use the configured model for one target repair. A caller can also submit `repair: { step, target: { name, path } }` using a candidate from the failure receipt. Start a fresh session for that request. A successful repaired replay saves a new `planId` and increments `planVersion`. Both versions remain available.

Programs run in an isolated JavaScript VM with a bounded browser API. The program budget is 20 seconds, 128 browser operations, 512 distinct statement receipts and 100,000 statement executions. Await browser calls before returning.

Set `deep: true` on `hopper_snapshot` to look for covered controls, closed option labels, CSS hover disclosures and button effect hints. Use it when opening a page or on an existing session.

In `hopper_code` and the `hopper_run` script, `page` supports `goto`, `goBack`, `goForward`, `url`, `title`, `viewportSize`, `waitForLoadState`, bounded waits, guarded mouse and keyboard operations, and `act`. Use `locator`, `getByRole`, `getByText`, or `getByLabel` to locate elements. Use `frameLocator` for an iframe admitted by the fence. Locators support `first`, `nth`, visible text and attribute reads, bounding boxes, waits, clicks, hover and typed edits to native fields.

`locator.field()` returns a form field's visible label, type and required flag.

```js
const heading = await page.getByRole('heading').first().innerText();
const rows = await page.locator('tr').allTextContents();
return { heading, rows };
```

Scripts run in a separate JavaScript runtime and send serialized requests to the guarded browser session. They have a 12-second timeout and a 24-call budget. The script API omits raw browser evaluation, network requests, files, uploads, browser contexts and CDP. All navigation checks robots policy. The network fence stays in place and commit controls use Hopper's separate approval flow. Navigation closes after field writes.

Set `HOPPER_VISION_URL` on the Hopper service to use a local ShowUI endpoint. For public read-only screenshots, set `HOPPER_VISION_CLOUD=1` on the service and pass `cloud: true` to permit an Opus fallback. Use synthetic data when connecting an agent hosted by a third party.

Hopper starts its service on the first tool call and prints the dashboard URL to stderr. Use `--eager` to start managed Chromium before the MCP handshake. To keep the dashboard running after the agent exits, start `hopper serve` and set `HOPPER_URL` in the MCP process environment. Set `HOPPER_HOME` to the server's state directory if it differs from your default.

From a checkout with `npm ci` complete, exercise stdio without an agent account.

```bash
node examples/claude-mcp.mjs
```

## Run a model with Hopper

Run `hopper agent --model PROVIDER:MODEL "task"` to give a model the same three browser tools. Codex and Claude Code connect over MCP. The Anthropic Messages API uses native tool calls. For llama.cpp and other OpenAI-compatible endpoints, Hopper asks for a JSON tool call or final answer on each turn. See the [model endpoint settings](quickstart.md#model-endpoints).

The CLI writes the task, tool calls, token counts the provider returns, and final answer to the Hopper run store. Open **Runs** in the dashboard for the model's startup and task times. Set `HOPPER_HOME` to the same state directory as your dashboard service. Standard Hopper approval rules apply.
