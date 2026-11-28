# Form compiler F7

The first visit bound 119 of F4's 150 frozen questions correctly. Cache replay after Opus verification reached 143/150, one above F4's Opus reference. All five offline section repairs passed. Six live Greenhouse and Lever forms produced field proof. Four available Ashby postings returned HTTP 200 and stopped with zero fields because their application queries target a path disallowed by Ashby's robots file. [Verification receipts](../../evidence/f7/verification.json), [Repair receipts](../../evidence/f7/repair.json), [Live receipts](../../evidence/f7/live.jsonl), [Ashby robots.txt](https://jobs.ashbyhq.com/robots.txt)

## Background verification

The benchmark kept F4's batch membership, field IDs, labels, and synthetic profile. It made 24 paired HTTP binding requests with verification off and on. The service queued checks after each response finished. The replay read the stored bindings and made zero model calls. The separate dry-fill integration test held the verifier open until after the first HTTP response arrived, then restarted the service and replayed the correction. [F4 frozen labels](../../evidence/f4/binding-labels.json), [F4 Opus receipts](../../evidence/f4/binding-opus.json), [F7 benchmark](../../test/measure-verification.mjs), [HTTP and restart test](../../test/plan-health.test.mjs)

| Binding path | Correct | Median | P90 |
| --- | ---: | ---: | ---: |
| Qwen with verification off | Timing control | 1,046 ms | 1,726 ms |
| First visit with verification queued | 119/150 | 902 ms | 1,900 ms |
| Cache replay after Opus | 143/150 | 1.58 ms | 2.24 ms |
| Background Opus check | 143/150 | 4,927 ms | 6,681 ms |

The first response median fell 144 ms and p90 rose 175 ms. The paired median change in HTTP and storage time after subtracting Qwen was −12.64 ms. The measurements show no median penalty from queueing and do show variation in the tail. The check changed 27 bindings and agreed with Qwen on 123. Earlier passes reached 141, 139, and 140 correct answers. Two early Opus batches returned prose. The final verifier uses structured output and medium effort. Its instructions distinguish general candidate privacy consent, demographic consent, and answers tied to a specific prior response. [Raw comparisons](../../evidence/f7/verification.json), [Verifier](../../src/model.mjs)

The authenticated host API and dashboard show pass rates over the last 50 completed fills, field binding states, the oldest fast binding, versions, and repairs. The service records the fast answer, the Opus answer, and why the cached binding changed. It retains verified rule bindings and the prior plan version. The service remains dry-only. [Dashboard](../../evidence/f7/dashboard.png), [Health response](../../evidence/f7/repair.json)

## Offline repairs

Each changed copy replayed a plan compiled against its original. Timing starts at section repair and ends at proof. The Facebook copies share a local filename preview so both can supply dry file-selection evidence. Flatpickr's added question used a synthetic portfolio URL. [Fixture pairs](../../evidence/f7/repair-fixtures), [Repair proofs and timings](../../evidence/f7/repair.json)

| Fixture | Change | Section | Proof | Repair time | Model calls |
| --- | --- | --- | --- | ---: | ---: |
| Facebook | Rename Description to Describe it! | Fixture | 6/6 | 63.24 ms | 0 |
| jQuery UI | Move the date input into a fieldset | Fixture | 1/1 | 9.85 ms | 0 |
| Flatpickr | Add a required portfolio question | Screening | 2/2 | 306.70 ms | 1 |
| Select2 | Replace the Select2 widget with a native select | Applicant | 1/1 | 8.99 ms | 0 |
| Poshmark | Restrict the file input to PNG | Documents | 1/1 | 20.76 ms | 0 |
| Poshmark | Change the input to JPEG while supplying a PNG | Documents | Broken | 43.02 ms | 0 |

The first five repairs kept version 1 and saved version 2. The JPEG case kept the PNG version and recorded the refused file step on the broken section. A separate HTTP test changed a field's value during replay, checked that the repair touched only that section, and verified that a persistent mismatch produced a broken receipt. [Repair history](../../evidence/f7/repair.json), [Replay mismatch test](../../test/plan-health.test.mjs)

![Host health showing plan versions and repair outcomes](../../evidence/f7/dashboard.png)

## Live dry fills

Ten fresh HTTP 200 application URLs received one cold and one replay load each. A ClickHouse posting returned HTTP 404 on both attempts and is reported separately. The service proved 71/75 supplied fields cold and 69/73 on replay across the six forms that rendered fields. Three Lever replays still had a broken screening section. Each made one Qwen call during repair. Palantir's replay also proved three locator repairs using rules. The other three replays used cache with zero model calls. [Posting selection](../../evidence/f7/live-entries.json), [Live receipts](../../evidence/f7/live.jsonl), [Document load ledger](../../evidence/f7/load-budget.jsonl)

| Form | F4 cold proof / seconds | F4 replay proof / seconds | F7 cold proof / seconds | F7 replay proof / seconds |
| --- | --- | --- | --- | --- |
| Greenhouse Figma | 12/12 · 1.067 | 12/12 · 0.953 | 13/13 · 2.015 | 13/13 · 1.444 |
| Greenhouse Reddit | 14/14 · 1.302 | 14/14 · 1.266 | 16/16 · 1.987 | 15/15 · 1.905 |
| Greenhouse Stripe | 10/10 · 1.795 | 10/10 · 1.183 | 10/10 · 1.634 | 9/9 · 1.296 |
| Lever Wealthfront | 9/11 · 4.022 | 9/11 · 3.257 | 10/11 · 2.711 | 10/11 · 4.870 |
| Lever Palantir | 11/13 · 3.829 | 11/13 · 1.927 | 12/14 · 5.761 | 12/14 · 5.387 |
| Lever Zoox | 9/11 · 2.789 | Driver error | 10/11 · 3.199 | 10/11 · 3.558 |

Times start at page ready and include actions and proof. F4 rows use the earlier postings for the same companies. F7 also records a trace for each action. [F4 result table](REPORT-F4.md), [F7 live timings](../../evidence/f7/live.jsonl)

| Cohort | Cold field proof | Replay field proof | Cold median after ready | Replay median after ready |
| --- | ---: | ---: | ---: | ---: |
| F4 corpus | 274/318 | 264/307 | 2.073 s | 1.353 s |
| F7, six rendered forms | 71/75 | 69/73 | 2.363 s | 2.731 s |

The 22 live fill attempts and 13 Ashby navigation invocations recorded zero submits, zero commit clicks and zero released writes. The ledger includes 42 document reservations and a maximum of three loads per URL including prior F5 visits. [F4 summary](../../evidence/f4/summary.json), [F7 load ledger](../../evidence/f7/load-budget.jsonl), [F7 audits](../../evidence/f7/live.jsonl)

## GraphQL and Ashby

The fence uses GraphQL.js to parse every document in a POST. In the headless loopback test, a same-origin query reached the server. A mutation, mixed batch, mixed document, subscription, ordinary POST, and upload endpoint were refused. A query redirect stopped at the first endpoint. The audit recorded the operation names. Both browser transports use the same CDP check, and the read-only navigation route uses the same parser. [GraphQL.js parser](https://www.graphql-js.org/api-v16/language/), [Loopback test](../../test/graphql.test.mjs)

| Ashby posting | Cold HTTP / total | Replay HTTP / total | Rendered or proved |
| --- | --- | --- | --- |
| Hex AI Research Engineer | 200 · 6.370 s | 200 · 5.857 s | 0 fields |
| Hex Detection and Response Engineer | 200 · 6.011 s | 200 · 5.858 s | 0 fields |
| ClickHouse Data Platform Engineer | 200 · 6.026 s | 200 · 5.883 s | 0 fields |
| Hex Software Engineer, Backend | 200 · 6.401 s | 200 · 5.856 s | 0 fields |
| ClickHouse Growth Engineer | 404 · 5.922 s | 404 · 5.858 s | 0 fields |

The fill runs logged 18 GraphQL POSTs refused by site policy. The F7 rerun of F5's Ashby goals reached six application shells at Ramp, Linear, Hex, Perplexity, WorkOS, and Clay. All had zero fields. Retool returned HTTP 404. Notion, OpenAI, Modal, Cohere, ElevenLabs, and Zapier had each used all three board loads before F7. The navigation runs logged 36 policy refusals. The live rows record the Opus verifier in use during that pass, before the final prompt revision for the frozen set. [Live receipts](../../evidence/f7/live.jsonl), [Goal receipts](../../evidence/f7/ashby-goals.jsonl), [Robots receipts](../../evidence/f7/robots.jsonl)

## Tests and commits

`npm test` passed all 35 tests. The local Qwen server shut down after the experiments. [Test log](../../evidence/f7/tests.log), [Model shutdown](../../evidence/f7/model-shutdown.json)

- `031c99c` merges the extension and trace writer into the navigation branch.
- `6a5b693` adds background verification, section repair, plan health, and the GraphQL fence.
