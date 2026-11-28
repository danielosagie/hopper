# Form compiler service

`fc serve` runs the form compiler on loopback. It stores each dry fill and interactive session in SQLite. The dashboard reads that store through the API and shows the compiled form, field proof and browser screenshots. The default pool admits three sessions. At three concurrent dry fills, the offline fixtures sustained 43 fills per minute.

## Browser and store

The service owns one headless Chromium process. It keeps unused browser contexts warm and replaces each used context. The existing request fence closes before the first write. The service dispatches typed field intents through the F2 actor and measures zero submissions using the network and frame counters. It records page-generated submits that the guard blocked. Session actions use `fill`, `choose`, `check`, `date` and `upload`. [Adapter](../../server/browser-adapter.mjs), [pool](../../server/pool.mjs), [guard](../../src/guard.mjs)

SQLite holds runs, steps, whole-form plans, section bindings, widget recipes and their site and form associations. Each step has a compiled view, actions, a diff, timings and a screenshot reference. Each fill also records the final proof, required questions, model rounds and a submission audit. Browser screenshots are PNG files under the state directory. The migration imports F2 plans, section bindings and recipes on the first start. It links historical plans and recipes to their known hosts. A new run links those entries to its observed form fingerprint. [Store](../../server/store.mjs), [F2 plans](../../evidence/f2/plans.json), [F2 recipes](../../evidence/f2/recipes-local.json)

A site pass requires verified browser safety, at least one matched field, every assigned value proved and every required field answered. Recent runs include interactive sessions. Pass rate and latency use completed dry fills. A gated or interrupted fill counts in the pass-rate denominator, and a run contributes to latency when it has a total timing.

The default state directory is `~/.local/state/form-compiler`. The server creates a bearer token file with mode 600 on first start. The dashboard keeps the token in the current tab's session storage. The bundled synthetic photo and resume are available for file inputs. Local Qwen starts on the first model call and stops with the service. [Usage](../../README.md), [SDK](../../sdk/index.mjs), [CLI](../../cli/fc.mjs)

## API examples

The server listens on `127.0.0.1:4747` by default. Use `Authorization: Bearer <token>` for the data routes and `Content-Type: application/json` on JSON requests. A missing or incorrect token returns 401. JSON examples omit some repeated fields. The URLs ending in `.invalid` name the offline fixtures in the test server.

### Open a session

`POST /v1/sessions`

```json
{"url":"https://fixture.invalid/facebook"}
```

201

```json
{"sessionId":"s1","view":{"fingerprint":"f1","text":"# Marketplace\n5 text Title","json":[{"id":5,"kind":"text","label":"Title","visible":true}],"gate":null}}
```

### Read a session

`GET /v1/sessions/s1/view` returns 200. The diff starts at the last delivered view, including the one returned when opening the session.

```json
{"view":{"fingerprint":"f1","text":"# Marketplace\n5 text Title = \"Example shirt\"","json":[{"id":5,"kind":"text","label":"Title","value":"Example shirt"}]},"diff":"~ 5 text Title = \"Example shirt\""}
```

### Act on a session

`POST /v1/sessions/s1/act`

```json
{"intents":[{"op":"fill","id":5,"value":"Example shirt"}]}
```

200

```json
{"diff":"~ 5 text Title = \"Example shirt\"","receipts":[{"op":"fill","id":5,"value":"Example shirt","onPage":"Example shirt","verified":true}]}
```

### Close a session

`DELETE /v1/sessions/s1` returns 204 with an empty body. The trace remains available under the session ID. Idle sessions close after five minutes.

### Fill and prove

`POST /v1/fill`

```json
{"url":"https://fixture.invalid/select2","data":{"state":"California"},"mode":"dry"}
```

200

```json
{
  "runId":"r1",
  "proof":[{"id":1,"key":"state","kind":"custom dropdown","asked":"California","onPage":"California","match":true}],
  "needs":[],
  "timings":{"total":{"ms":847.2,"start":{"loadavg":"3.85 3.07 1.88","ioAvg10":{"some":63.56,"full":62.62}},"end":{"loadavg":"3.85 3.07 1.88","ioAvg10":{"some":63.56,"full":62.62}}}}
}
```

A dry run that reaches a gate still returns its run ID. Read the trace for its status and failure.

### Read a run

`GET /v1/runs/r1` returns 200.

```json
{
  "id":"r1","host":"fixture.invalid","kind":"fill","status":"passed","fingerprint":"f2",
  "proof":[{"asked":"California","onPage":"California","match":true}],"needs":[],
  "safety":{"submits":0,"verified":true,"writesReleased":0},
  "steps":[{"sequence":1,"phase":"open","view":{"text":"# Page\n1 dropdown State"},
    "actions":[],"diff":"","screenshot":{"path":"screenshots/r1/1.png","url":"/v1/runs/r1/screenshots/1"}}]
}
```

`GET /v1/runs/r1/screenshots/1` returns 200 with `Content-Type: image/png` and the PNG bytes. The relative path is a reference in the local state directory.

### List recent runs

`GET /v1/runs?limit=10` returns 200.

```json
{"runs":[{"id":"r1","host":"fixture.invalid","kind":"fill","status":"passed","totalMs":847.2}]}
```

### List sites

`GET /v1/sites` returns 200.

```json
{"sites":[{"host":"fixture.invalid","runCount":1,"passRate":1,"medianMs":847.2,"p90Ms":847.2,
"lastFailure":null,"forms":[{"fingerprint":"f2","runCount":1,"passRate":1,"medianMs":847.2,"p90Ms":847.2,"lastFailure":null}]}]}
```

### Read a site

`GET /v1/sites/fixture.invalid` returns 200. A failure records the run ID, reason, field kind and field label when available.

```json
{
  "host":"fixture.invalid","runCount":1,"passRate":1,"medianMs":847.2,"p90Ms":847.2,"lastFailure":null,
  "forms":[{"fingerprint":"f2","runCount":1,"passRate":1,
    "sections":[{"name":"applicant","hash":"section1","fields":[{"id":1,"kind":"dropdown","question":"State","required":true}]}],
    "plans":[{"hash":"plan1","sections":[{"name":"applicant","hash":"section1","bindings":["state"]}]}],
    "recipes":[{"family":"Select2","opener":"mouseOpen","options":"role=option","search":true}],
    "runs":[{"id":"r1","status":"passed"}]}],
  "plans":[{"hash":"plan1"}],"recipes":[{"family":"Select2"}],"runs":[{"id":"r1","status":"passed"}]
}
```

### Submit

`POST /v1/submit` with `{}` always returns 403.

```json
{"error":{"code":"submit_disabled","message":"Submitting a form requires human approval. The service has no approval flow."}}
```

### Pool capacity

A request for another browser session while all three slots are occupied returns 429.

```json
{"error":{"code":"pool_limit","message":"maxSessions is 3. POST /v1/fill requested another browser session for https://fixture.invalid/select2.","limit":"maxSessions","value":3,"request":{"method":"POST","path":"/v1/fill","url":"https://fixture.invalid/select2"}}}
```

### Dashboard files

`GET /` returns the dashboard HTML with status 200. `GET /dashboard.css` returns 200 and `text/css`. `GET /dashboard.mjs` returns 200 and `text/javascript`. The dashboard sends the token in the authorization header on API calls, including screenshot requests.

## Offline measurements

I used the Facebook and Poshmark replays and offline Select2 and flatpickr replays. The load test used warmed browsers and cached or rule bindings. It collected the same screenshots and SQLite traces as the normal API. Every measured fill matched its expected fields. The test ran on the Ryzen 5 5600X host with Node 22.23.3. The raw samples include the start and end load average and I/O pressure for each timed operation. [Benchmark code](../../test/measure-service.mjs), [raw measurements](../../evidence/f3/benchmark.json)

| Concurrent fills | Fills | Median | P90 | Fills/min | 1-minute load, start to end | I/O pressure, start to end |
| ---: | ---: | ---: | ---: | ---: | --- | --- |
| 1 | 12 | 1.56 s | 2.06 s | 40 | 3.85 to 4.26 | 63.56% to 67.96% |
| 2 | 16 | 2.50 s | 3.37 s | 47 | 4.37 to 4.46 | 71.15% to 70.35% |
| 3 | 12 | 3.04 s | 4.81 s | 43 | 4.58 to 4.67 | 68.14% to 69.95% |
| 4 | 16 | 3.27 s | 6.02 s | 52 | 4.63 to 4.44 | 68.16% to 63.23% |

The median first doubled at four concurrent fills. The default `maxSessions` is three, and a fourth request gets 429. A separate test at three completed 33 fills in 46.02 s, or 43 per minute. Median latency was 3.07 s and p90 was 5.29 s. The 1-minute load went from 4.53 to 4.12 and I/O pressure went from 69.17% to 75.07%. These measurements describe the host under load during the campaign. [Throughput samples](../../evidence/f3/benchmark.json)

The Chromium process tree used 84.92 MiB of proportional set size with no contexts and 148.71 MiB with three unused contexts. The mean increment was 21.26 MiB per warm context. At those samples the 1-minute load was 5.80, I/O pressure was 65.97% and swap use was about 11%. [Memory samples](../../evidence/f3/benchmark.json)

The sequential engine call took 95.54 ms median with the same per-step observations and audit. Its caller omitted screenshot capture and SQLite writes. The 1-minute load went from 5.96 to 5.80. The full trace over HTTP took 1,572.38 ms median, a difference of 1,476.84 ms. A direct in-process call that included screenshots and SQLite took 1,944.90 ms median. The benchmark alternated call order across 12 pairs. The load during those pairs was 4.43 to 5.96 with I/O pressure near 71% to 79%. The paired wall-clock delta varied with I/O load. The HTTP client spent a median 109.68 ms outside the service's reported total, including the final SQLite write. [Overhead samples](../../evidence/f3/benchmark.json)


A separate pass timed the HTTP request and the service invocation that handled it. The service clock included the final SQLite write. In the sequential test the median outside that clock was 3.15 ms and p90 was 4.04 ms. The 1-minute load went from 5.59 to 13.31 as I/O pressure rose from 79.74% to 91.68%. At three concurrent fills the median outside the service clock was 647.61 ms and p90 was 1,096.49 ms. The load went from 14.69 to 13.70 and I/O pressure went from 92.29% to 90.52%. That difference includes time waiting for the Node process to handle concurrent requests.

On that second pass, at three concurrent fills the median was 9,669.38 ms over HTTP with the full trace. The bare engine took 153.27 ms median at the same concurrency. Its 1-minute load stayed at 13.70 and its I/O pressure stayed at 90.06%. [Transport and concurrent engine samples](../../evidence/f3/transport.json)

## Live smoke test

I selected three postings from public job-board feeds, checked their IDs against the earlier visit ledgers and loaded each application form once through `POST /v1/fill`. All three pages returned HTTP 200. The runs used the synthetic applicant profile, and each stored audit verified zero submits, zero commit clicks and zero released writes. I opened all three stored runs from their site pages in the dashboard. Their traces remain in the local database. [Posting discovery](../../evidence/f3/discovery.json), [proof and load samples](../../evidence/f3/live.json)

| ATS and company | Run ID | Matched / asked | Unanswered | HTTP time | 1-minute load, start to end | I/O pressure, start to end |
| --- | --- | ---: | ---: | ---: | --- | --- |
| Greenhouse, Duolingo | `65bdbbfc-bc7e-412b-82a8-6e8f064fb077` | 8 / 12 | 23 | 112.91 s | 8.43 to 8.89 | 37.12% to 11.27% |
| Lever, Zoox | `c1786d38-f708-4e44-b69f-3a5807851c39` | 7 / 8 | 10 | 64.13 s | 8.89 to 11.72 | 11.27% to 46.00% |
| Ashby, Hex | `3bc77db4-a0ee-49ea-815c-ccf39518e43a` | 5 / 6 | 0 | 15.36 s | 11.72 to 11.75 | 50.89% to 46.14% |

All three results were partial. F4 was using the GPU at the start, so I ran this lane's Qwen on the CPU. The shared model startup took 51.31 s at a 1-minute load of 8.32 to 6.79. Duolingo included that startup and a model timeout. Zoox also timed out. Both runs continued with rules and available cached bindings. Hex received a binding response in 7.93 s at a 1-minute load of 11.82 to 12.08. Its file read-back still differed. The live model process stopped when the service closed. [Live receipts](../../evidence/f3/live.json)

## Dashboard evidence

- The sites page shows the three live hosts and the offline fixture host. [Sites screenshot](../../evidence/f3/sites.png)
- The site page shows the Facebook form's sections, plan, recipe and recent runs. [Site screenshot](../../evidence/f3/site.png)
- The run page shows the seven matched Facebook fields, the SKU action and diff, the browser capture and the zero-submit audit. [Run screenshot](../../evidence/f3/run.png)

## Engine integration

`server/engine.mjs` exposes `open`, `view`, `act`, `fill` and `close`. Its browser adapter supplies navigation, CDP snapshots, screenshots, gate inspection, audit and disposal. The same interface can be implemented by another browser transport.

The sole new engine export is `fillCompiled` in `src/browser.mjs`. It reuses the F2 binder, cache replay, actor and proof for a caller that already owns a browser session. The older benchmark still calls it through `run`. [Service entry points](../../server/engine.mjs), [engine export](../../src/browser.mjs), [adapter](../../server/browser-adapter.mjs)

## Verification

`npm test` passed 20 tests. The Chromium suite proves fields in the Facebook, Poshmark, Select2, flatpickr and jQuery UI replays. It also checks model binding, missing auth, the disabled submit route, capacity rejection, interactive diffs, trace persistence and dashboard navigation through screenshots. The CLI also ran against a temporary loopback HTML form. [Tests](../../evidence/f3/tests.log), [API checks](../../test/service.test.mjs)

## Commits

- `d880507` adds the service, dashboard, SDK, CLI and tests.
- `e57d454` covers the jQuery UI datepicker replay through the API.
- `Record form compiler service measurements` adds this report, the measured runs and the dashboard screenshots.
