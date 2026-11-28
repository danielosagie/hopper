# Form Compiler F10

Ten public dry goals reached their submit controls. They proved 92 of 101 supplied field values, compared with 9 of 16 in F8. The compiler clicked no commit controls, submitted no forms, and released no writes. The warm listing goal met the 10% latency target. The fixture fill medians stayed above it. [Live receipts](../../evidence/f10/live.jsonl), [matched timing receipts](../../evidence/f10/timings-f10.jsonl)

## Warm model

`fc serve` starts one Qwen process before accepting model-capable work. The authenticated `GET /v1/health` route and the Sites dashboard report its state. During startup and reload, the service returns HTTP 503 with `Retry-After: 1` for fill, navigate, extract, and goal requests. The service keeps the process warm and replaces it after an unexpected exit. An unavailable model leaves rules and cached mappings available. The managed runtime still uses its private socket and in-memory token. [Model lifecycle](../../server/model.mjs), [HTTP route](../../server/index.mjs), [health screenshot](../../evidence/f10/sites.png)

The measured startup took 1,796 ms at a one-minute load of 1.49. F8 recorded a 55.915 s startup on its first extraction pass. F10 returned the first one-call extraction in 590 ms after readiness. Five later one-call requests had a median of 401.84 ms and a p90 of 408.48 ms. Killing the model process changed health to Reloading and a replacement reached Ready in 2,164 ms. The same extraction still used its cached mapping after the restart. Shutdown left zero model children. These timings use the pinned Qwen weights already on disk. [F10 startup, inference, and crash receipt](../../evidence/f10/model.json), [F8 startup sample](../../evidence/f8/extract-pilot.jsonl)

## Live field proof

The F8 Vercel country and sponsorship dropdowns opened with no options. Greenhouse now hydrates before the initial read fence freezes. The F8 Greenhouse city picker and Lever current-location box had no lookup results. The dry-goal path now admits one matching location GET from the top frame after the actor types a city query. It checks robots.txt, refuses redirects, and keeps the rest of the page frozen. A recorded Greenhouse pilot identified the public lookup's parameter names. The final run proved all eight location fields. [F8 field receipts](../../evidence/f8/do-live-pilot.jsonl), [F8 picker traces](../../evidence/f10/f8-picker-traces.json), [Greenhouse pilot and confirmation](../../evidence/f10/geo-pilot.jsonl)

Two F8 Vercel questions asked whether the applicant lived in a listed country or state. The binder supplied California to both. It now leaves those questions unanswered. Vercel's authorization menu offered three different legal bases for permission to work. A generic Yes leaves the basis unanswered. F8's Zoox receipt had no resume to select. F10 used a synthetic PDF and proved selection without transfer on all four Lever forms. Four Greenhouse forms kept the synthetic file in their input without showing filename or progress evidence. The proof still marks those four selections unproven. The other five misses were four recruiting source choices and one relocation question. [Final field receipts](../../evidence/f10/live.jsonl), [binding rules](../../src/bind.mjs)

| Form | Family | Proved | Unanswered required | Model calls | Wall time | Start load |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Vercel | Greenhouse | 10/12 | 6 | 1 | 3.165 s | 4.21 |
| Figma | Greenhouse | 11/12 | 3 | 0 | 2.123 s | 0.95 |
| Discord | Greenhouse | 11/12 | 10 | 1 | 2.776 s | 0.95 |
| Scale AI | Greenhouse | 10/11 | 4 | 1 | 2.674 s | 0.96 |
| Wealthfront | Lever | 10/12 | 5 | 1 | 4.178 s | 0.44 |
| Palantir | Lever | 12/13 | 7 | 1 | 6.437 s | 0.31 |
| Zoox | Lever | 10/11 | 1 | 1 | 11.964 s | 0.37 |
| CMG | Lever | 11/11 | 0 | 0 | 1.712 s | 0.44 |
| TargetQA practice form | Other | 4/4 | 0 | 1 | 9.418 s | 0.44 |
| MDN contact form | Other | 3/3 | 0 | 1 | 0.957 s | 0.35 |
| **F10** | **10 forms** | **92/101 (91.1%)** | **36** | **8** | **2.970 s median** | **0.44 median** |
| **F8** | **2 forms** | **9/16 (56.3%)** | **5** | **2** | **6.807 s median** | See receipts |

The denominator counts field rows that received a supplied value, as F8 did. Required questions with no matching supplied answer appear in the unanswered column. Each counted URL had one document load. The load ledger also includes pilot URLs. A Selenium practice form raised the existing password gate. The final sample uses the permitted MDN contact form and TargetQA practice form. The ATS discovery used public job board GETs. [F10 goal receipts](../../evidence/f10/live.jsonl), [F8 goal receipts](../../evidence/f8/do-live-pilot.jsonl), [pilot receipts](../../evidence/f10/live-pilot.jsonl), [discovery](../../evidence/f10/discovery.jsonl), [robots checks](../../evidence/f10/robots.jsonl), [load ledger](../../evidence/f10/load-budget.jsonl), [Lever postings API](https://github.com/Lever/postings-api), [MDN fixture source](https://github.com/mdn/learning-area/blob/main/html/forms/your-first-HTML-form/first-form.html)

## Dashboard and demo

The dashboard strips nested error prefixes, keeps each status together, and shows model health as one row. Runs lists goals and extractions. Extraction detail shows the returned value, source node, and source text. Goal detail shows which form stages replayed their cached bindings.

- [Locked dashboard](../../evidence/f10/locked.png), [Sites and model health](../../evidence/f10/sites.png), [site detail](../../evidence/f10/site-detail.png), [site map](../../evidence/f10/site-map.png), [Runs](../../evidence/f10/runs.png)
- [Extraction](../../evidence/f10/extract-run.png), [navigation](../../evidence/f10/navigation-run.png), [goal](../../evidence/f10/goal-run.png), [cached goal](../../evidence/f10/replay-run.png)
- [Dry fill](../../evidence/f10/fill-run.png), [session](../../evidence/f10/session-run.png), [error detail](../../evidence/f10/failure-run.png)

`fc demo` opens the bundled listing and application in a fresh local service. It prints each run's time, model calls, and dashboard link. The two-step application proved five values and stopped before Submit application on both passes. The replay reused both form plans and both navigation edges. The bundled pages and Qwen ran locally. The dashboard recorder observed zero requests outside the loopback service. Use `fc demo --keep-open` to follow the links while the service runs. [Demo command](../../cli/demo.mjs), [recorded dashboard video](../../evidence/f10/demo.mp4), [demo receipts](../../evidence/f10/demo.json)

| Demo step | Wall time | Model calls | Start load |
| --- | ---: | ---: | ---: |
| Extract listing | 593.38 ms | 1 | 3.28 |
| Navigate to application | 113.22 ms | 0 | 3.34 |
| Fill two-step form | 290.67 ms | 0 | 3.34 |
| Replay from cache | 258.08 ms | 0 | 3.34 |

The CLI took 5.02 s from launch through shutdown at a starting load of 3.72. The captured dashboard video is 9.64 s. [CLI receipt](../../evidence/f10/demo-cli.json), [MP4](../../evidence/f10/demo.mp4)

## Latency on matched fixtures

The matched run used five fixtures, six fills per fixture and adapter, and five listing goals with a warm model and a new extraction mapping. The three revisions used the same installed Qwen build through the private service. F8's original warm listing had already initialized the navigation tokenizer. F9's reported 1,252 ms sample spent 561 ms in its first navigation, versus 17 ms in the F8 sample. F10 initializes the tokenizer at service startup. [F8 historical listing](../../evidence/f8/do-warm.jsonl), [F9 historical listing](../../evidence/f9/offline-do.jsonl), [benchmark code](../../test/measure-f10.mjs)

| Matched case | F8 median / p90 | F9 median / p90 | F10 median / p90 | F10 vs F8 | Median start load F8 / F9 / F10 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Listing goal, one model call | 655.32 / 668.15 ms | 668.99 / 672.92 ms | 671.09 / 679.73 ms | +2.4% | 0.44 / 0.97 / 7.61 |
| Playwright fixture fill | 56.86 / 392.66 ms | 98.03 / 427.03 ms | 91.00 / 405.56 ms | +60.0% | 0.45 / 1.15 / 10.02 |
| Extension fixture fill | 86.88 / 2,225.46 ms | 161.44 / 2,319.03 ms | 165.62 / 2,318.29 ms | +90.6% | 0.46 / 1.06 / 9.45 |

The compiler reuses isolated worlds until their execution contexts are destroyed, combines text dispatch with immediate read-back, and skips redundant snapshots and native listener inspection. Extension setup overlaps independent operations on the blank tab. The extension still persists ownership and installs its own fence before navigation. Both adapters keep the fence installed through teardown and record the final audit. The Poshmark CDP profile shows 9 to 1 isolated-world creations, 17 to 6 listener queries, and 11 to 10 snapshots. Each pass installed one document-start script on the working frame and fulfilled one intercepted document. The fixture has no live response-stage fetches. The live paths still classify requests and filter response headers. Compared with F9, median page load fell from 25.25 to 17.23 ms in Playwright and from 33.53 to 26.99 ms in the extension. F10 median screenshot capture and final audit were 29.10 and 11.91 ms in Playwright and 40.44 and 21.43 ms in the extension. [Protocol profile](../../evidence/f10/profiles.json), [F8 timings](../../evidence/f10/timings-f8.jsonl), [F9 timings](../../evidence/f10/timings-f9.jsonl), [F10 timings](../../evidence/f10/timings-f10.jsonl)

The fixture medians remain above the F8 target. A final screenshot and a fenced tab close still run before the fill response. The earlier F8 path could return while the screenshot was pending. The five-fixture parity check and the original F9 safety tests passed unchanged. `npm test` passed 61 tests. [F8 and F9 original latency rows](../../evidence/f9/fixture-latency.json), [parity receipt](../../evidence/f10/parity.json), [test log](../../evidence/f10/tests.log)

## Whole-system numbers

Times use wall-clock HTTP elapsed unless the row states otherwise. Timing cells give median and p90 when there are multiple samples. The receipts include one-minute host load and ten-second I/O pressure.

| Operation | Result | Start load | Receipt |
| --- | --- | ---: | --- |
| Read a page | 8 offline sessions opened and compiled in 26.98 / 34.69 ms | 8.36 median | [F10 read timings](../../evidence/f10/timings-f10.jsonl) |
| Cold form fill with a warm model | 248.01 ms, 1/1 field, 1 call, new form | 7.61 | [F10 cold fill and model trace](../../evidence/f10/timings-f10.jsonl) |
| Warm fixture fill | 91.01 / 400.53 ms, 25 Playwright replays, 0 calls | 10.02 median across fixture passes | [F10 fixture receipts](../../evidence/f10/timings-f10.jsonl) |
| Form cache replay | 79.61 ms, 1/1 changed value, 0 calls | 7.61 | [F10 cache replay](../../evidence/f10/timings-f10.jsonl) |
| Cold navigation map | 101.92 ms, 3 documents, 0 calls | 7.61 | [F10 first navigation](../../evidence/f10/timings-f10.jsonl) |
| Warm navigation map | 93.42 / 101.35 ms, 4 runs, 2/2 mapped edges, 0 calls | 7.61 median | [F10 navigation replay](../../evidence/f10/timings-f10.jsonl) |
| Cold extraction mapping | 391.56 / 438.42 ms over 5 new mappings on a warm model, 1 call each | 7.61 median | [F10 cold extraction](../../evidence/f10/timings-f10.jsonl) |
| Warm extraction mapping | 60.81 / 62.76 ms over 5 cached mappings, 0 calls | 7.61 median | [F10 cached extraction](../../evidence/f10/timings-f10.jsonl) |
| Extraction accuracy | 61/61 checked values across 15 F8 observations | Per sample | [F8 expected values](../../evidence/f8/extract-expected.json), [receipts](../../evidence/f8/extract.jsonl) |
| Dry goal | 10 public goals reached their boundary in 2.970 / 9.673 s, 92/101 fields proved | 0.44 median | [F10 public goals](../../evidence/f10/live.jsonl) |
| Binding accuracy | F7 fast bindings 119/150, verified replay 143/150 | 1.41 / 1.42 median | [F7 binding receipts](../../evidence/f7/verification.json) |
| Repair | F7 repaired five changed sections in 8.99 to 306.70 ms and refused the incompatible upload | 0.77 to 0.84 | [F7 repair receipts](../../evidence/f7/repair.json) |
| Extension parity | 5/5 fixtures match on initial and final views, fingerprints, and field proof | 6.85 / 6.85 median | [F10 adapter parity](../../evidence/f10/parity.json) |
| Trace overhead, F6 transport comparison | -9.29% median sequential, +1.21% at three concurrent fills, 24 samples per arm and concurrency | 11.01 to 12.83 | [F6 trace benchmark](../../evidence/f6/transport.json) |
| Submission audit | 74 verified runs across public goals, fixture fills, and demo steps. Zero commits, submits, or released writes. The two loopback adapter probes each blocked a native submit and a file transfer. | 0.44 live median, per fixture and demo sample | [Public audit](../../evidence/f10/live.jsonl), [fixtures](../../evidence/f10/timings-f10.jsonl), [demo](../../evidence/f10/demo.json), [loopback probes](../../evidence/f10/parity.json) |

## Before Scout or Anorha could use it

- Keep applications and listings in dry mode until a human approval flow can authorize a specific verified commit.
- Add credentialed session consent and retention controls for candidate data, listing data, and screenshots.
- Prove more real resume and image selection interfaces while keeping uploads fenced.
- Handle application shells and forms whose required reads fail the site's robots policy.
- Add exact answers for employer-specific source, relocation, and authorization questions.
- Verify extension detach behavior in a real Chrome profile and resolve the shared Chrome reporting and history limits recorded in F9.
- Bring the traced fixture fills within the latency budget at both adapters.

## Commits

- `aa070b3` warms inference, repairs dry goal proof, adds the dashboard pages and the offline demo, and removes browser round trips.
- `Record warm model and dry goal measurements` adds this report and its receipts.
