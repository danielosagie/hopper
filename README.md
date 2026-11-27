# Form Compiler

Form Compiler reads web pages, follows public links, and fills forms in a guarded browser. It returns the fields it proved and stops before submission.

## Start

On Linux with Node.js 22.13 or later, install the dependencies once.

```sh
npm ci
npx playwright install chromium --only-shell
npm link
```

Start the service with one command.

```sh
fc serve
```

Use `npm exec -- fc serve` to start from the checkout. Bash has an `fc` history builtin. To use the linked command in Bash, run `enable -n fc` first. Open `http://127.0.0.1:4747` and paste the token from the file printed at startup. The default state directory is `~/.local/state/form-compiler`. Set `FC_HOME` to change it.

The service loads Qwen at startup, keeps it warm, and restarts it after an exit. The health route is available while the model boots. Model-capable requests return HTTP 503 during startup or reload. Use `fc serve --no-model` for rules and cached mappings or pass `--model-url http://127.0.0.1:8080` for a running llama.cpp server. For the built-in runtime, put `model.gguf`, `bin/llama-b12814`, and `bin/cudart-llama-b12814-bin-ubuntu-cuda-12.8-x64` under `FC_LLAMA_HOME`, which defaults to `~/.local/share/form-compiler-f1`. The same weights work for navigation, extraction, and field binding. [Qwen GGUF weights](https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF), [llama.cpp build b12814](https://github.com/ggml-org/llama.cpp/releases/tag/b12814)

Run `fc demo` for an offline listing extraction, application navigation, two-step dry fill, and cache replay. It prints each run link and saves the traces in a fresh directory. Use `fc demo --keep-open` to view the dashboard until you press Ctrl-C, or reopen saved runs with `FC_HOME=<demo-directory> fc serve --no-model` on the same port.

## HTTP API

Set `FORM` to a public form URL you can visit and `BOARD` to its careers board. Set `SESSION` and `RUN` to IDs returned by the commands.

```sh
FC=http://127.0.0.1:4747
TOKEN=$(cat "${FC_HOME:-${XDG_STATE_HOME:-$HOME/.local/state}/form-compiler}/token")
FORM='https://example.org/form'
BOARD='https://job-boards.greenhouse.io/vercel'
auth=(-H "Authorization: Bearer $TOKEN")
json=(-H 'Content-Type: application/json')

# Dashboard
curl "$FC/"
curl "${auth[@]}" "$FC/v1/health"

# Open, inspect, change, and close a session. Pick the field ID from the view.
curl "${auth[@]}" "${json[@]}" "$FC/v1/sessions" -d "{\"url\":\"$FORM\"}"
curl "${auth[@]}" "$FC/v1/sessions/$SESSION/view"
curl "${auth[@]}" "${json[@]}" "$FC/v1/sessions/$SESSION/act" \
  -d '{"intents":[{"op":"fill","id":1,"value":"test@example.com"}]}'
curl "${auth[@]}" -X DELETE "$FC/v1/sessions/$SESSION"

# Fill a form or follow a public route.
curl "${auth[@]}" "${json[@]}" "$FC/v1/fill" \
  -d "{\"url\":\"$FORM\",\"mode\":\"dry\",\"data\":{\"email\":\"test@example.com\"}}"
curl "${auth[@]}" "${json[@]}" "$FC/v1/navigate" \
  -d "{\"url\":\"$BOARD\",\"goal\":\"Open the application for the first Engineer job.\"}"

# Extract page data. You can send sessionId in place of url.
curl "${auth[@]}" "${json[@]}" "$FC/v1/extract" \
  -d '{"url":"https://example.org/","schema":{"type":"object","properties":{"title":{"type":"string"}},"required":["title"]}}'

# Follow a goal and fill each declared step before stopping at submit.
curl "${auth[@]}" "${json[@]}" "$FC/v1/do" \
  -d "{\"url\":\"$BOARD\",\"goal\":\"Open the first Engineer job and fill the application.\",\"data\":{\"email\":\"test@example.com\"},\"stopAt\":\"submit\"}"

# Inspect saved runs, screenshots, and site history.
curl "${auth[@]}" "$FC/v1/runs?limit=10"
curl "${auth[@]}" "$FC/v1/runs?kind=extract"
curl "${auth[@]}" "$FC/v1/runs/$RUN"
curl "${auth[@]}" "$FC/v1/runs/$RUN/screenshots/1" -o step.jpg
curl "${auth[@]}" "$FC/v1/sites"
curl "${auth[@]}" "$FC/v1/sites/example.org"
curl "${auth[@]}" "$FC/v1/site-map"

# Always returns HTTP 403.
curl -i -X POST "$FC/v1/submit"
```

Extraction takes a JSON Schema with explicit scalar types and named properties. Arrays read repeated rows with one template, and can return records or scalar values. A proof gives a JSON Pointer, the browser node ID and frame, and the node's text. A URL proof also names the `href` attribute. Check `valid` and `missing` before using the result. A new page kind and schema can use one model call. SQLite stores the row selectors for later pages of the same kind. A goal accepts an optional `schema` to extract data at the destination.

A dry fill or goal that reaches a commit control can return a `proposal` with a screenshot, field proof hash, page fingerprint and exact control location. `POST /v1/approvals` accepts `{"proposalId":"…"}` and returns a single-use token with a 15-second lifetime. `POST /v1/commit` accepts `{"token":"…"}`.

Commits are limited to the listing and application fixtures owned by this service on `127.0.0.1`. The normal service starts with fixtures disabled. The approval integration test enables them in process and exercises both adapters with synthetic data. Public runs stay dry. The run detail shows the proposal, approval and commit audit.

Run the approval test with `node --test test/f12-approval.test.mjs`.

## JavaScript SDK

```js
import { createClient } from './sdk/index.mjs';

const fc = createClient({ token });
const run = await fc.do(boardUrl, 'Open the first Engineer job and fill the application.', {
  first: 'Taylor', email: 'test@example.com',
});
const trace = await fc.runs.get(run.runId);
console.log(run.stop, run.needs, trace.steps);

const session = await fc.session(formUrl);
try {
  const field = session.initialView.json.find(control => control.label === 'Email');
  if (field) await session.act([{ op: 'fill', id: field.id, value: 'test@example.com' }]);
  const result = await session.extract({
    type: 'object', properties: { email: { type: 'string' } }, required: ['email'],
  });
  console.log(result.data, result.proof);
} finally {
  await session.close();
}
```

Session actions are `fill`, `choose`, `check`, `date`, and `upload`. File selection takes a `resume` or `photo` key and uses the packaged synthetic files.

## Browser adapters and safety

Headless Chromium is the default. The extension in `extension/` forwards the same CDP commands to a dedicated tab. Pair it through its options using the service port, the local `pairing-token` file, the exact hosts you approve, and the absolute path to this checkout's `fixtures` folder. Pass `adapter: 'extension'` on sessions or fills. A tray app can call the local HTTP API or SDK. The two browser drivers in this repo are headless Chromium and the extension.

Dry mode changes fields in the browser. The guard blocks commit clicks and native form submits. The fence blocks writes and uploads. Headless fill can admit same-origin GraphQL queries during page setup. After the first field write, the page recipe must declare the exact query and its inputs. A declared location picker can make a one-time lookup for the actor's query. The extension uses a browser network rule to block all tab requests after hydration. Each adapter keeps interception active while closing the tab. Navigation, URL extraction, and goal runs check robots.txt. Navigation allows at most one model call per document and three per goal. The same goal limit covers model calls for binding and extraction in `/v1/do`.

With model mode enabled, `/v1/fill` can queue a background Claude CLI check. The check receives field labels, profile keys and types. Use `fc serve --no-cloud-verification` to turn it off. [Threat model](THREAT-MODEL.md)

For a client-side wizard, give each stage an ID and a `data-fc-step` attribute. Give an explicit `type="button"` labeled `Next` or `Continue` a `data-fc-continue` attribute set to the next stage's ID. That stage starts hidden. The guard checks the live button. The service advances only if the browser shows the declared next stage and the audit sees no network attempts or form submits during the transition. [Wizard example](fixtures/f8/listing-wizard.html)

## Dashboard

**Sites** shows the model's current state and each host's history. **Runs** lists goals and extractions. Goal runs show the stop control, field proof, unanswered questions, and step timeline. Extraction runs show each value and its source node. Open a step for the compiled view, action result, and timing. **Site map** shows saved navigation transitions and navigation runs. Open a host's form fingerprint to see binding versions and repairs.
