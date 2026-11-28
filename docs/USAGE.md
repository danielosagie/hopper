# Using Hopper

[Install Hopper and run the offline demo](../README.md#quick-start).

The `fc` executable is a deprecated alias for this release. In Bash, `env fc` bypasses the shell built-in. Hopper reads deprecated `FC_*` environment variables and prints a notice. The corresponding `HOPPER_*` value takes precedence.

## Adapters and integrations

| Adapter | How to use it |
| --- | --- |
| Headless Chromium | The local service opens a disposable browser context for each run. |
| Chromium extension | [Set up a dedicated profile](../extension/README.md). Pair it with the local service and select `adapter: "extension"` on a session or fill. |
| Hosted Chromium | Run `hopper serve --adapter hosted`. Docker runs Chromium and its egress proxy. The API, Qwen, cache and dashboard stay on the host. |
| Anorha tray | Run `hopper emit-tray replay.html --item item.json` to write `post.ts` and `post.json` for the tray's dry task runner. |

The [Scout mapper](../integrations/scout/index.mjs) converts candidate profiles to compiler data and formats unanswered required questions for Scout. The [tray emitter](../integrations/tray/emit.mjs) accepts a saved listing fixture or a public single-page listing and declares independent read-backs and the final control.

For tray learning, run `pnpm build:fc-learner <hopper-checkout>` in the tray source checkout. The build writes `build/fc-learner.mjs` in the Hopper checkout. Install Hopper's npm dependencies and its Playwright Chromium before running the learner.

Set `ANORHA_HOPPER_ROOT` to the Hopper checkout, `ANORHA_FC_FIXTURES` to the local fixture configuration, `ANORHA_FC_PORT` to a loopback port, and `ANORHA_FC_TOKEN` to a local token. Run `node integrations/tray/start-learner.mjs -- <command> [args...]` to run a command after the learner is warm and stop the learner when the command exits. The command inherits the local compiler port and token. To manage the command and learner separately, omit `-- <command>`. Read the `fc-learner-ready` JSON line before invoking the tray CLI, then stop the launcher when the CLI exits.

The launcher checks the bundle's Hopper SHA against the checkout before it starts. It reports `fc-learner-listening` after the port binds and `fc-learner-ready` after the compiler and judge load. Authenticated compile requests get HTTP 503 while the learner warms. At 15 seconds the launcher reports `FC_LEARNER_STARTUP_TIMEOUT` with the last startup stage and elapsed time.

The hosted browser has only loopback networking. Its per-run CA stays in the disposable Chromium profile. The proxy checks public GETs and freezes before field actions. A declared location recipe can receive a one-use GET. The host sends approved field intents over a Unix socket without mounting the model socket or state directory in Docker. [Architecture](ARCHITECTURE.md) · [Threat model](../THREAT-MODEL.md)

## SDK and HTTP API

```js
import { createHopperClient } from 'hopper';

const hopper = createHopperClient({ token });
const fill = await hopper.fill(formUrl, { first: 'Taylor', email: 'test@example.com' });
const trace = await hopper.runs.get(fill.runId);
console.log(fill.proof, fill.needs, trace.safety);
```

Send the local API token as a bearer credential. The API opens sessions at `/v1/sessions`, applies typed intents at `/v1/sessions/:id/act` and closes sessions with DELETE. Use `/v1/fill` for a dry fill, `/v1/navigate` for read-only navigation, `/v1/extract` for schema-based extraction or `/v1/do` for a goal with `stopAt: "submit"`. The dashboard links run steps, screenshots, audits and the binding history. `/v1/health` reports model state.

## Canvas and map sessions

`hopper vision <url>` compiles a page in a fresh Chromium profile. Pass `--headed` to see the browser or `--steps steps.json` to run a JSON array of typed operations. A click with a `target` looks for an exact DOM label before it asks a model to locate the label in a CDP screenshot. Point actions also accept an `at` object with CSS pixel coordinates. The CLI tries ShowUI 2B Q4_K_M first when a screenshot needs grounding. It expects a llama.cpp server and Qwen2-VL 2B vision projector at `http://127.0.0.1:49130`. Use `--model-url` for a different loopback port and `--local-model` for a different model alias. Install Tesseract for OCR.

Pass `--cloud-fallback` for public read-only pages to let Opus ground a target when the local model fails or when a checked click leaves the screenshot unchanged. Hopper sends the public screenshot and target for that lookup.

Map operations take `{ "op": "flyTo", "place": "Atlanta, GA" }`, `{ "op": "zoom", "level": 15 }`, `{ "op": "pan", "dx": 60, "dy": 0 }` and `{ "op": "readVisibleLabels" }`. Place can also be an object with `lat`, `lon` and `zoom`. Hopper uses the map URL for camera changes it can express there. It can also dispatch CDP clicks, drags, wheel events, keystrokes and pinch gestures. Use `check` with a `text`, `url` or a pixel `region` and `minChange` to verify a step. Pass `--evidence <dir>` to save the screenshots.

Use `--steps steps.json --learn skill.json` to save a verified sequence and `hopper vision --replay skill.json` to run it again. A step can use an `anchor` with a two-number `offset` in CSS pixels. Replay opens the saved URL, resolves each anchor through the DOM or OCR, and uses the model when neither can locate it. Hopper stops on account and human verification gates. Local vision and browser sessions run apart from the form service and its profile data.

Hopper checks robots.txt for each agent-chosen document URL, its redirects, and automated reads such as APIs, feeds, sitemaps and lists. The browser loads the page's rendering requests, including scripts, images, map tiles and XHR GETs, under the network fence. Google Earth's admitted launcher can load its same-origin renderer once. Live vision actions run in sequence at least one second apart. Keep each live session to a few minutes.

The dashboard's **Leads** page reads `leads.json` from the service's state directory. Each row holds fields with a `value`, `url` and `proof`. `src/lead-evidence.mjs` writes the snapshot atomically and exports per-value proof to CSV. [Atlanta Maps and Earth results](reports/REPORT-F33.md) · [Earlier canvas and map results](reports/REPORT-F30.md)

## Application tasks

Start a background task with `hopper task start task.json`, or load the JSON file in **Tasks** in the dashboard. The authenticated `POST /v1/tasks` takes `goal`, a flat `profile`, board URLs in `sources`, `criteria`, and an application `limit` from 1 to 40. Set `perCompanyCap` to 1 through 40. It defaults to 3. Criteria accepts `titles`, `excludeTitles`, `locations`, and `requireLocation`. Supply `profile.years` and comma-separated `profile.skills` to compare the profile with posting requirements. The service reads public Greenhouse and Lever posting feeds when robots.txt permits, and explains each kept role in the queue.

`GET /v1/tasks/:id` reports board and application progress, ranking decisions, proof links, screenshots, and submit controls. `POST /v1/tasks/:id/answers` accepts `{"answers":{"<question ID>":"Exact answer"}}`. A local model groups employer questions in batches. The dashboard shows each original wording and offers only choices that appear in every variant. Answers refill affected forms from locally captured page responses and create new proof.

The service saves reusable answers in its local SQLite database by `profileId` or the supplied profile email. Use a stable `profileId` if the email can change. An optional `answerBank` on task creation accepts previously supplied entries with `question`, `kind`, `value`, and displayed `options` for choice controls. The form must ask the same question and offer matching choices. Employer agreements stay scoped to the application.

The local Playwright service saves checkpoints in SQLite and resumes interrupted work on restart. A task loads each public document at most once and checks robots.txt for documents and task feeds. The runner sizes each pass from measured board, ranking, and application times and caps its work budget at 45 minutes. At a one-minute load average of 6 or swap use of 50%, the runner starts only one unit at a time. Above 90% swap it waits. Each task has a 96-call model budget. The named terminal errors are `task_wall_time_limit` and `task_model_limit`. The task queue holds dry results for review. Public commits stay disabled.

For extension location pickers, `hopper serve --offline-locations public-locations.json` accepts up to 16 public lookup responses. Each entry has an exact recipe `url` and a JSON string in `body`. Use public location data captured from the supported Greenhouse or Lever lookup route. The extension uses those responses inside its sealed working page. A cache miss leaves the location question open.

## Fixture approvals

Only registered loopback fixtures can create a commit proposal. Open the run in the dashboard to check the target, screenshot and field proof. Use the separate `approver-token` credential to approve or reject. A proposal holds the fixture for up to 60 seconds. An approval expires within 15 seconds and permits one click and one registered POST. The fixture guard rechecks the page and fields before commit. Restarting the service invalidates approvals.

`POST /v1/approvals` and `DELETE /v1/approvals` take `proposalId` and the approver credential. `POST /v1/commit` takes the single-use token with the API credential. Public runs and hosted runs stay dry. `/v1/submit` returns HTTP 403.

Run `node --test --test-concurrency=1 test/*.test.mjs` to check the adapters and approval fixtures.

See the [latest system measurements](reports/REPORT-F18.md#final-system-table).
