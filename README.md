# Form compiler

The compiler takes a page URL and supplied values, exposes numbered controls, binds data keys and runs typed field operations, and returns a JSON receipt. The local service can run in a new headless Chromium context or in a tab owned by the test extension.

```sh
npm ci
npx playwright install chromium
npm test
npm run bench -- --mode=local,cache,opus
node src/summarize-f2.mjs
```

The measured manifest is in `fixtures/corpus-f2.json`. `npm run discover` samples public postings and excludes the F1 posting IDs. The benchmark resumes from the receipts in `evidence/f2/runs` and counts visits in `evidence/f2/load-budget.jsonl`. Choose a subset with `--only=offline,custom`. `FC_EVIDENCE` changes the output directory. The load ledger remains shared. Chromium uses Playwright's headless shell. `FC_CHROMIUM` selects another local Chromium executable.

The local backend expects llama.cpp build `b12814` and the Qwen3-4B-Instruct-2507 Q4_K_M GGUF under `~/.local/share/form-compiler-f1`. The layout is `bin/llama-b12814`, `bin/cudart-llama-b12814-bin-ubuntu-cuda-12.8-x64` and `model.gguf`. Set `FC_LLAMA_HOME` to change that location. The benchmark stops its loopback server after the local pass. The Opus backend uses the installed, authenticated Claude CLI with the exact `claude-opus-5-5` model ID. [llama.cpp release](https://github.com/ggml-org/llama.cpp/releases/tag/b12814), [GGUF weights](https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF)

## Engine entry point

`src/browser.mjs` exports `launch()` and `run(browser, entry, data, options)`. Pass an `ask(input, schema)` binder, a tokenizer with `encode(text)`, and a `reserveLoad` callback. Share the object returned by `emptyCache()` and a recipe map across runs. Call `remember(cache, receipt.plan)` to save bindings after a run. The receipt includes the view, binding sources, typed writes, timings, per-field proof, exact unanswered questions, and network audit.

The rule binder runs before the model. A model receives only unresolved fields and returns a map of field IDs to data keys, skips, or unanswered questions. The runtime picks the operation from the control kind. For a custom dropdown it opens the widget, scopes the newly visible options to the popup, searches if needed, selects the best unique match, and reads the control back. Cache replay uses the current data against the saved binding and runs the same proof. Applicant, document, link, and screening sections have separate fingerprints.

`observe.mjs` consumes public CDP commands on a session with a `send(method, args)` interface. The service uses Playwright CDP sessions or forwards the same commands through `chrome.debugger`. The observer counts candidate listener queries. Delegated and closed-source handlers may run without a listener on the eventual control.

The runtime makes local DOM changes. A capture-phase guard blocks form and commit clicks, and the network fence closes before actions begin. Read-back records a selected file by name. For public applications, the fence blocks transfer to upload endpoints.

## Local service

Use Node 22.13 or newer with the Playwright Chromium headless shell installed.

```sh
npm ci
npx playwright install chromium --only-shell
npm exec -- fc serve
```

Open `http://127.0.0.1:4747/` and enter the local bearer token from the file named at startup. The default state directory is `~/.local/state/form-compiler`. The service keeps its SQLite database, browser screenshots, API token and extension pairing token there. Set `FC_HOME` to use another directory and `FC_URL` to point the CLI at a server on a different port. Both token files have mode 600.

```sh
npm exec -- fc view https://example.com/form
npm exec -- fc fill https://example.com/form --data fixtures/profile.json
npm exec -- fc runs --limit 10
```

The service starts the local Qwen runtime when a binder call is first needed. This uses the same `FC_LLAMA_HOME` layout described above. Use `fc serve --no-model` for rules and cached bindings or `fc serve --model-url http://127.0.0.1:8080` to use an existing Qwen-compatible llama.cpp server. File inputs accept the packaged synthetic resume and photo.

The SDK uses ESM and a caller-supplied bearer token.

```js
import { createClient } from './sdk/index.mjs';

const fc = createClient({ token });
const run = await fc.fill(url, { email: 'fake@example.com' });
const trace = await fc.runs.get(run.runId);
const session = await fc.session(url);
try {
  const field = session.initialView.json.find(control => control.label === 'Email');
  if (field) await session.act([{ op: 'fill', id: field.id, value: 'fake@example.com' }]);
  const { view, diff } = await session.view();
  console.log(view.text, diff);
} finally {
  await session.close();
}
```

Session actions use `fill`, `choose`, `check`, `date` and `upload`. An upload also takes `key: 'resume'` or `key: 'photo'`. Session IDs also identify their traces. A session releases its browser context when closed or after five idle minutes. The service accepts dry fills and blocks submissions.

## Read-only navigation

Send a URL and goal to `POST /v1/navigate` with the local bearer token. To specify a search term or title separately, use `data.query` or `data.title`.

```js
const run = await fc.navigate(
  'https://job-boards.greenhouse.io/reddit',
  'Open the application for the first job whose title contains "Engineer".',
);
console.log(run.status, run.runId, run.view?.url, run.modelCalls, run.map);
```

The response includes the final view, each visited page, the action path, model calls, timing and the browser audit. Each timing includes host load samples. Network time spans the browser's document loads through DOM readiness. The dashboard's **Site map** shows the learned transitions and navigation runs. `GET /v1/site-map` returns the same data. `GET /v1/runs/:id` returns a saved run.

Navigation follows observed public links and loads the URLs described by GET search forms. Menus and tabs open while the request fence is closed. An application can be the destination of a public link. Navigation blocks account pages, POST forms, and commit controls. The model can choose an eligible numbered action, and the runtime checks the resulting page before it counts a map step.

## Extension test adapter

The standalone Manifest V3 extension in `extension/` pairs with the service over a loopback WebSocket. For test profiles, open the extension's options and enter the service port and the contents of `pairing-token` in the service state directory. The extension opens one working tab and closes it when the run ends or the service disconnects.

Set `adapter: 'extension'` in the JSON body of `POST /v1/sessions` or `POST /v1/fill`. With the SDK, call `fc.session(url, { adapter: 'extension' })` or `fc.fill(url, data, { adapter: 'extension' })`. The default adapter is `playwright`. Both service adapters use the same CDP fence and submit guard. The extension allows read methods during page load and blocks network requests once the form is ready.

The extension integration test launches Playwright's full Chromium in headless mode with a temporary persistent profile. Run it with `node --test test/extension.test.mjs` after installing Chromium without `--only-shell`. The extension allows one active tab at a time. File selection uses the service's packaged synthetic fixtures and assumes Chromium runs on the same machine.

The trace keeps step views and diffs as text. Final captures and failed-step captures are small JPEGs. The writer thread queues text traces in SQLite before returning the corresponding API result and batches their application to the run store. `node test/measure-service.mjs --compare-transport evidence/f6/transport.json` measures traced HTTP fills and bare engine calls at one and three simultaneous fills.

## Plan health and repair

`GET /v1/sites/:host` returns the pass rate over up to 50 completed fills for the host and each form fingerprint. It includes binding states, the oldest fast binding, plan versions, and repair receipts. Open the host in the dashboard to see the same history.

Dry fills use rules first and Qwen for the remaining bindings. After the HTTP response finishes, the local service checks fast bindings with Claude Opus. The job sends the same field questions and supplied profile values to Opus. The job survives a service restart. A correction records the Qwen and Opus bindings and becomes the answer on later visits to that page. Rules enter the cache as verified. A real submission would require verified or corrected bindings.

When a saved locator or its proof fails, the service binds and proves that section against the open page. A successful repair adds a version. A failed repair records the section as broken and keeps the failed step and the prior version.

The browser fence parses JSON GraphQL envelopes and raw GraphQL bodies. The destination must share the page's origin and every operation must be a query. The audit records operation names for permitted and refused POSTs. Uploads and GraphQL redirects stay fenced. A site admission policy can also refuse the read.
