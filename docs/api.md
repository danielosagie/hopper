# API

Each `POST /v2` route accepts JSON and the service's bearer token. The default loopback address is `http://127.0.0.1:4747`. The command `hopper serve` prints the address and token file.

<!-- api-types:start -->
<!-- Generated from sdk/index.d.ts. Run npm run docs:api after editing the declarations. -->
| HTTP | JavaScript and TypeScript | Result |
| --- | --- | --- |
| `POST /v2/see` | `see(source: PageSource, options?: { adapter?: Adapter; keepOpen?: boolean; interactive?: boolean; detail?: 'brief' \| 'normal' \| 'full'; focus?: string; deep?: boolean })` | `SeeResult` |
| `POST /v2/act` | `act(session: Session, intents: Intent[])` | `ActResult` |
| `POST /v2/:verb` | `interact(verb: 'snapshot' \| 'execute' \| 'done' \| 'act' \| 'code' \| 'point' \| 'screenshot' \| 'finish', options: Record<string, unknown>)` | `BrowserActionResult` |
| `POST /v2/run` | `run(goal: string, options: GuidedRunOptions)` | `GuidedRunResult<T>` |
| `POST /v2/run` | `run(goal: string, options: RunOptions)` | `RunResult<T>` |
| `POST /v2/run` | `run(goal: string, options: BackgroundOptions)` | `BackgroundResult` |
| `POST /v2/extract` | `extract(source: PageSource, schema: JsonSchema)` | `ExtractResult<T>` |
| `DELETE /v1/sessions/:id` | `close(session: Session)` | `void` |

| Envelope field | Type |
| --- | --- |
| `ok` | `boolean` |
| `data` | `Data \| null` |
| `proof` | `Proof[]` |
| `needs` | `Need[]` |
| `run` | `RunLink \| null` |
| `timings` | `Timings` |
| `error` | `ErrorInfo \| null` |
| `visited?` | `VisitedPage[]` |
<!-- api-types:end -->

- `see` takes a `url` or `sessionId`. For a URL, set `keepOpen: false` for a one-off read or choose an `adapter`.
- `act` takes `sessionId` and `intents`, using the numbered controls from `see`.
- `interact` calls `act`, `code`, `point` or `screenshot` by verb. Browser actions return the updated view of changed regions.
- `run` takes a `goal`. Supply `url` and `data` to fill a form, `url` or `sessionId` with `steps` or guarded `code` to run browser actions, or `sources` and `limit` for a background task. The only supported `stopAt` is `submit`.
- `extract` takes a `url` or `sessionId` and a JSON `schema` with explicit types and named properties.

A single-URL `run` returns navigation and field proof, its stop control, and any missing answers. Pass ordered page URLs, paths or titles in `requiredVisits` to check that each document appears in `visited`. A background `run` with `sources` and `limit` returns HTTP 202 and a task link. Set the limit to 1 through 40. Successful schema-backed runs and extractions include `answer`, the proved JSON value. An incomplete extraction can return HTTP 200 with `ok: false` and the missing paths.

`run` is null when the request did not create or access a trace. `error` contains `code`, `message`, and `fix`. Check the envelope's `ok` even for HTTP 200. The SDK throws for transport errors and returns API errors in the envelope. Use `close` to release a session's browser slot. Idle sessions expire after five minutes.

## HTTP

From the checkout, start the [fixture service](../README.md#quickstart). These commands use its default state path and port. Set `HOPPER_TOKEN_FILE` or `HOPPER_HOME` when using a different token file or state directory.

```bash
base="${HOPPER_URL:-http://127.0.0.1:4747}"
state="${HOPPER_HOME:-${XDG_STATE_HOME:-$HOME/.local/state}/hopper}"
token="$(cat "${HOPPER_TOKEN_FILE:-$state/token}")"
curl -fsS "$base/v2/see" -H "Authorization: Bearer $token" \
  -H 'Content-Type: application/json' \
  -d '{"url":"https://fixture.invalid/wizard","keepOpen":false}'
```

## JavaScript and TypeScript

Import `createHopper({ token, baseUrl })` from `hopper` in a project with the package installed. The package includes [TypeScript declarations](../sdk/index.d.ts). This example uses Node package self-reference from the checkout and the same fixture service.

```bash
node --input-type=module <<'JS'
import { homedir } from 'node:os';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHopper } from 'hopper';

const state = process.env.HOPPER_HOME ??
  join(process.env.XDG_STATE_HOME ?? join(homedir(), '.local', 'state'), 'hopper');
const token = await readFile(process.env.HOPPER_TOKEN_FILE ?? join(state, 'token'), 'utf8');
const hopper = createHopper({ token: token.trim(), baseUrl: process.env.HOPPER_URL });
const result = await hopper.extract('https://fixture.invalid/item/100', {
  type: 'object', properties: { price: { type: 'number' } }, required: ['price'],
});
if (!result.ok) throw Error(result.error.message);
console.log(result.data.price, result.proof[0].path);
JS
```

`createHopperClient` provides the v1 compatibility API for managed fills, tasks, traces, and commit receipts. Poll `tasks.get(id)` for progress, send exact answers with `tasks.answer(id, answers)`, and use `runs.get(id)` for the full trace. The HTTP counterparts are `GET /v1/tasks/:id`, `POST /v1/tasks/:id/answers` with an `answers` object keyed by question ID, and `GET /v1/runs/:id`.

## Python

Use Python 3.11 or later. Install with `python3 -m pip install ./sdk/python` from the checkout. Import `Hopper` from `hopper_sdk`. Its methods map to the same four routes. Python method arguments use snake case, and result dictionaries use the original JSON field names. The package includes inline types and uses the standard library for HTTP.

```bash
python3 examples/python-sdk.py
```


An allowlisted local Playwright dry fill can return a proposal. Open its run in the dashboard to review and approve it with the separate approver credential. The `/v1/submit` route returns `403`. An approved proposal goes through `/v1/commit`, and the run records the receipt when the site confirms the submission. [Application approvals](safety.md#application-approvals)
