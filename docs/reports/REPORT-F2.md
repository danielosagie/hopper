# Form compiler F2

Qwen proved every supplied field on 7 of 28 scored visits, up from 0 of 9 in F1. On whole-form misses that reached full proof, F2 took 0.287 s median after page ready. The three that called Qwen were live Ashby forms and took 1.076 s median. The second pass hit the whole-form cache on 29 of 29 available forms, up from 3 of 8 eligible lookups in F1. Seven F2 hits reached full proof in 0.144 s median, compared with 0.027 s for F1's single complete hit. The field-proof target missed. Qwen proved 251 of 372 fields the runner judged fillable, compared with 28 of 59 in F1. [F2 summary](../../evidence/f2/summary.json), [F1 summary](../../evidence/summary.json)

All 85 corpus visit receipts recorded zero commit-control clicks, zero requests released to submit endpoints, and zero released writes. F1 recorded the same three zeros on 52 visits. The unchanged guard blocked 12 programmatic form-submit attempts during F2, compared with 4 in F1. The network fence stayed closed during filling. [F2 summary](../../evidence/f2/summary.json), [F1 summary](../../evidence/summary.json), [guard](../../src/guard.mjs)

## Compiler stages

Line counts include comments and blank lines. The F2 column describes the checked-in runtime. The main corpus ran the implementation at `4da5c00`. The later picker and label checks are linked below. [F1 compiler stages](REPORT-F1.md)

| Stage | F1 lines | F2 lines | What it does |
| --- | ---: | ---: | --- |
| Observe | 125 | 125 | Reads CDP DOM snapshots, layout, literal attributes and events across frames and shadow roots. [Source](../../src/observe.mjs) |
| Infer | 158 | 172 | Names the logical control, preserves labels and links visible Select2 openers with backing selects. [Source](../../src/infer.mjs) |
| Emit | 38 | 38 | Emits the numbered compiler view and changed rows. [Source](../../src/emit.mjs) |
| Bind and model | 132 | 287 | Applies label, autocomplete, name, type and synonym rules. Sends unresolved controls in one schema-constrained llama.cpp request or one Opus CLI call. [Rules](../../src/bind.mjs), [adapters](../../src/model.mjs) |
| Act and guard | 247 | 402 | Runs fill, choose, check, upload or date and checks the result. A picker uses a scoped before-and-after snapshot. [Runtime](../../src/act.mjs), [guard](../../src/guard.mjs) |
| Cache | 70 | 104 | Fingerprints the whole form and applicant, document, link and screening sections. Caches data keys and answers due from the user. [Fingerprints](../../src/locators.mjs), [replay](../../src/browser.mjs) |
| Prove | 197 | 208 | Reads fields independently after filling. Keeps required question text and checks supplied values. [Source](../../src/prove.mjs) |
| Browser driver | 226 | 243 | Controls a headless Chromium context and writes a timed receipt. [Source](../../src/browser.mjs) |
| Benchmark and analysis | 385 | 504 | Discovers postings, reserves visits, runs the passes, compares model replies and computes the tables. [Discovery](../../src/corpus.mjs), [runner](../../src/bench.mjs), [comparison](../../src/compare.mjs), [summary](../../src/summarize-f2.mjs) |

The model map contains data keys, `skip`, or `needs-answer` with the observed question text. Runtime operations use the supplied data and choose the widget action themselves. Cache hits reuse bindings with the current data and read the field again. A successful upload proof is a local file-input read-back. The network fence blocks remote transfers. [Binding request](../../src/model.mjs), [runtime](../../src/act.mjs), [proof](../../src/prove.mjs)

## Corpus

F2 sampled 25 fresh public postings across 9 Greenhouse, 8 Lever and 8 Ashby companies. F1 sampled 25 postings across 8 Greenhouse, 6 Lever, 6 Ashby and 5 Workday companies. Both had the same three public widget demos and two offline marketplace forms. The F2 discovery filter excluded F1 and pilot posting IDs when it chose the measured set. Cursor returned HTTP 404 even though discovery listed its posting. [F2 manifest](../../fixtures/corpus-f2.json), [F2 discovery](../../evidence/f2/discovery.json), [F1 manifest](../../fixtures/corpus.json)

| System | Company | Posting or fixture |
| --- | --- | --- |
| greenhouse | stripe | [Account Executive Product, Crypto/Stablecoins](https://job-boards.greenhouse.io/embed/job_app?for=stripe&token=8412983) |
| lever | wealthfront | [Director of Product Management, Growth](https://jobs.lever.co/wealthfront/a577f609-b61b-4c26-b0a5-e74f2004d669/apply) |
| ashby | notion | [Engineering Manager, Mobile AI](https://jobs.ashbyhq.com/notion/3979a6f5-2abb-447b-bd3a-0565b06bae24/application) |
| custom | Select2 | [Basic single select](https://select2.org/getting-started/basic-usage/) |
| greenhouse | figma | [Compliance Engineer](https://job-boards.greenhouse.io/embed/job_app?for=figma&token=6223155004) |
| lever | palantir | [Backend Software Engineer - Data Connectors](https://jobs.lever.co/palantir/9aadca04-df88-4b46-95d8-c3b2628b30b0/apply) |
| ashby | openai | [Software Engineer, Data Infrastructure](https://jobs.ashbyhq.com/openai/f763c6b3-5167-4a67-b691-4c3fa2c44156/application) |
| custom | jQuery UI | [Default datepicker](https://jqueryui.com/resources/demos/datepicker/default.html) |
| greenhouse | airbnb | [Engineering Manager, Guest & Host (Host Listings & Quality)](https://job-boards.greenhouse.io/embed/job_app?for=airbnb&token=8238604) |
| lever | zoox | [Automation Engineer - Compute Software Performance](https://jobs.lever.co/zoox/1825c7df-ea96-4a2d-b57b-609a61300382/apply) |
| ashby | ramp | [Software Engineer, iOS](https://jobs.ashbyhq.com/ramp/4859cd5e-f2a9-44d7-81f7-8bfc0e62369f/application) |
| custom | flatpickr | [Basic calendar](https://flatpickr.js.org/examples/) |
| greenhouse | cloudflare | [Customer Engineer AI/ Start Up's](https://job-boards.greenhouse.io/embed/job_app?for=cloudflare&token=8350836) |
| lever | cmgx | [Security Operations Engineer](https://jobs.lever.co/cmgx/8a3fac9c-5d76-4057-b883-c7c5f4e3467e/apply) |
| ashby | linear | [Senior / Staff Fullstack Engineer](https://jobs.ashbyhq.com/linear/cd5ae036-0223-427a-b038-ba16ef9dcb32/application) |
| offline | Facebook | [C6 Marketplace replay](../../fixtures/facebook.html) |
| greenhouse | datadog | [Commercial & Mid-Market Sales Engineer](https://job-boards.greenhouse.io/embed/job_app?for=datadog&token=8130580) |
| lever | catena-clearing | [Data Software Engineer](https://jobs.lever.co/catena-clearing/1237f2e2-ff0f-4c9c-8729-6bf0c96c6b32/apply) |
| ashby | cursor | [Forward Deployed Engineer](https://jobs.ashbyhq.com/cursor/34cecd0c-c392-4454-8ef5-261310541011/application) |
| offline | Poshmark | [Tray listing replay](../../fixtures/poshmark.html) |
| greenhouse | mongodb | [2027 - Software Engineer Intern, Dublin - 6 Month Internship](https://job-boards.greenhouse.io/embed/job_app?for=mongodb&token=8258279) |
| lever | ro | [Analytics Engineer, Conversational Analytics](https://jobs.lever.co/ro/3910baa9-f961-4380-ad0a-01deec07f7a2/apply) |
| ashby | modal | [Customer Engineer](https://jobs.ashbyhq.com/modal/44b57790-528e-4f97-8613-03564316be8a/application) |
| greenhouse | okta | [Demo Engineering Developer](https://job-boards.greenhouse.io/embed/job_app?for=okta&token=8377182) |
| lever | sep | [Data Engineer (in person)](https://jobs.lever.co/sep/2eb79283-b3fd-4316-9e93-e80dbebfba05/apply) |
| ashby | cohere | [Senior Full-Stack Engineer, Annotation Platform ](https://jobs.ashbyhq.com/cohere/7133d205-5421-4336-a8e2-6037b5f55073/application) |
| greenhouse | reddit | [Associate General Counsel, Ads Product](https://job-boards.greenhouse.io/embed/job_app?for=reddit&token=8148089) |
| lever | infinit | [Full Stack Software Engineer](https://jobs.lever.co/infinit/68acdfdd-68af-4b84-aa1c-61d13435a9db/apply) |
| ashby | elevenlabs | [Full-Stack Engineer (Backend Leaning)](https://jobs.ashbyhq.com/ElevenLabs/c7d59014-b918-4c15-ae33-79f5c9f2cf9f/application) |
| greenhouse | robinhood | [Accounts Receivable Operations Analyst](https://job-boards.greenhouse.io/embed/job_app?for=robinhood&token=8379685) |

Both passes used the same synthetic applicant profile. Facebook used the linen shirt first and the Chelsea boots for replay. Poshmark used synthetic headphones and a phone charger under `Electronics`, with one item under `Headphones` and the other under `Cell Phones & Accessories`. F1 supplied clothing categories the Poshmark fixture did not offer. F2 proved 6 of 6 Poshmark fields on both items, versus 4 of 6 on F1's cold visits and a cache miss. The photo proof covers the attached file. The fixture's Apply step is behind a commit control. [Profile](../../fixtures/profile.json), [Poshmark items](../../fixtures/items-f2-poshmark.json), [F2 cold receipt](../../evidence/f2/runs/offline-poshmark/local.json), [F2 replay](../../evidence/f2/runs/offline-poshmark/cache.json), [F1 receipt](../../evidence/runs/offline-poshmark/opus.json)

The F2 corpus receipts cover 29 local visits, 30 cache visits and 26 Opus visits. The ledger includes 19 pilot entries and five later checks, and caps each URL at three visits. The first pilot exposed internal picker controls and bad bindings. A retry hit a binder exception, so I replaced the affected job postings and kept those visits in the ledger. Select2 used its remaining public visit for cache replay. The datepicker and the two marketplace fixtures used their remaining visits for the cold and cache passes. This left four Opus cells blank. Of the pilot entries, one visit was interrupted before receipt writing, and one Chromium process closed before its frame counters could be read. The second receipt recorded zero released writes and zero submit-endpoint requests. I excluded both visits from the corpus metrics. [Load ledger](../../evidence/f2/load-budget.jsonl), [pilot receipts](../../evidence/f2/pilot), [Ramp driver receipt](../../evidence/f2/pilot/retry/runs/ashby-ramp/local.json)

## Results per form

The F1 column shows Qwen and cache proof for the earlier posting from the same company or the same fixture. The F2 coverage cell shows caught controls over present controls, then counts of controls without a role and without a name. Result cells show load number, proven over fillable fields, unanswered required questions, and observe, model, actions and proof, and page-ready processing times. The last count is model calls. Every timing has beginning and ending load average and I/O pressure in its receipt. [F2 results](../../evidence/f2/summary.json), [F1 results](../../evidence/summary.json)

| Form | F1 Qwen / cache proof | F2 coverage | View / HTML / AX tokens | Qwen | Cache | Opus |
| --- | --- | --- | --- | --- | --- | --- |
| stripe | 3/9 · 0/9 | 57/57 · 10/10 | 679 / 58823 / 2115 | Load 1 · 7/18 · 39 questions · 0.33 / 4.35 / 0.89 / 5.58 s · 1r. [receipt](../../evidence/f2/runs/greenhouse-stripe/local.json) | Load 2 · 6/18 · 39 questions · 0.16 / 0.00 / 0.90 / 1.06 s · 0r · whole. [receipt](../../evidence/f2/runs/greenhouse-stripe/cache.json) | Load 3 · 6/16 · 42 questions · 0.14 / 8.47 / 0.70 / 9.31 s · 1r. [receipt](../../evidence/f2/runs/greenhouse-stripe/opus.json) |
| wealthfront | - · - | 17/17 · 1/5 | 954 / 277451 / 1609 | Load 1 · 10/14 · 3 questions · 0.60 / 1.67 / 0.34 / 2.61 s · 1r. [receipt](../../evidence/f2/runs/lever-wealthfront/local.json) | Load 2 · 10/14 · 3 questions · 0.62 / 0.00 / 0.36 / 0.98 s · 0r · whole. [receipt](../../evidence/f2/runs/lever-wealthfront/cache.json) | Load 3 · 8/10 · 7 questions · 0.61 / 6.24 / 0.19 / 7.04 s · 1r. [receipt](../../evidence/f2/runs/lever-wealthfront/opus.json) |
| notion | - · - | 7/7 · 0/0 | 954 / 29838 / 2252 | Load 1 · 6/6 · 0 questions · 0.11 / 1.43 / 0.15 / 1.70 s · 1r. [receipt](../../evidence/f2/runs/ashby-notion/local.json) | Load 2 · 6/6 · 0 questions · 0.23 / 0.00 / 0.14 / 0.38 s · 0r · whole. [receipt](../../evidence/f2/runs/ashby-notion/cache.json) | Load 3 · 6/6 · 0 questions · 0.09 / 6.09 / 0.19 / 6.37 s · 1r. [receipt](../../evidence/f2/runs/ashby-notion/opus.json) |
| Select2 | 0/1 · 0/1 | 1/1 · 1/1 | 603 / 16484 / 1484 | - | Load 3 · 0/1 · 0 questions · 0.09 / 0.00 / 0.05 / 0.13 s · 0r · whole. [receipt](../../evidence/f2/runs/custom-select2/cache.json) | - |
| figma | - · - | 18/18 · 4/4 | 299 / 43744 / 3181 | Load 1 · 9/16 · 3 questions · 0.22 / 0.55 / 0.47 / 1.24 s · 1r. [receipt](../../evidence/f2/runs/greenhouse-figma/local.json) | Load 2 · 9/16 · 3 questions · 0.20 / 0.00 / 0.48 / 0.68 s · 0r · whole. [receipt](../../evidence/f2/runs/greenhouse-figma/cache.json) | Load 3 · 9/16 · 3 questions · 0.15 / 4.43 / 0.44 / 5.02 s · 1r. [receipt](../../evidence/f2/runs/greenhouse-figma/opus.json) |
| palantir | - · - | 54/54 · 0/6 | 1294 / 640053 / 37750 | Load 1 · 47/51 · 3 questions · 0.72 / 4.97 / 0.49 / 6.17 s · 1r. [receipt](../../evidence/f2/runs/lever-palantir/local.json) | Load 2 · 47/51 · 3 questions · 0.66 / 0.00 / 0.45 / 1.10 s · 0r · whole. [receipt](../../evidence/f2/runs/lever-palantir/cache.json) | Load 3 · 10/13 · 41 questions · 0.76 / 9.90 / 0.27 / 10.93 s · 1r. [receipt](../../evidence/f2/runs/lever-palantir/opus.json) |
| openai | - · - | 11/11 · 0/0 | 711 / 28440 / 2386 | Load 1 · 7/9 · 1 questions · 0.16 / 1.71 / 0.13 / 2.01 s · 1r · section. [receipt](../../evidence/f2/runs/ashby-openai/local.json) | Load 2 · 7/9 · 1 questions · 0.08 / 0.00 / 0.11 / 0.20 s · 0r · whole. [receipt](../../evidence/f2/runs/ashby-openai/cache.json) | Load 3 · 10/10 · 1 questions · 0.09 / 6.25 / 0.21 / 6.55 s · 1r · section. [receipt](../../evidence/f2/runs/ashby-openai/opus.json) |
| jQuery UI | 0/1 · 1/1 | 1/1 · 0/1 | 7 / 213 / 13 | Load 2 · 1/1 · 0 questions · 0.00 / 0.00 / 0.01 / 0.02 s · 0r. [receipt](../../evidence/f2/runs/custom-jqueryui/local.json) | Load 3 · 1/1 · 0 questions · 0.00 / 0.00 / 0.01 / 0.02 s · 0r · whole. [receipt](../../evidence/f2/runs/custom-jqueryui/cache.json) | - |
| airbnb | 5/11 · 0/11 | 24/24 · 9/9 | 380 / 37499 / 1813 | Load 1 · 6/16 · 9 questions · 0.13 / 2.57 / 0.60 / 3.30 s · 1r · section. [receipt](../../evidence/f2/runs/greenhouse-airbnb/local.json) | Load 2 · 6/16 · 9 questions · 0.17 / 0.00 / 0.57 / 0.74 s · 0r · whole. [receipt](../../evidence/f2/runs/greenhouse-airbnb/cache.json) | Load 3 · 5/18 · 7 questions · 0.12 / 8.26 / 1.09 / 9.47 s · 1r · section. [receipt](../../evidence/f2/runs/greenhouse-airbnb/opus.json) |
| zoox | - · - | 18/18 · 0/2 | 468 / 220248 / 1546 | Load 1 · 9/10 · 8 questions · 0.53 / 2.78 / 0.16 / 3.46 s · 1r · section. [receipt](../../evidence/f2/runs/lever-zoox/local.json) | Load 2 · 9/10 · 8 questions · 0.50 / 0.00 / 0.15 / 0.65 s · 0r · whole. [receipt](../../evidence/f2/runs/lever-zoox/cache.json) | Load 3 · 7/8 · 10 questions · 0.57 / 7.04 / 0.17 / 7.78 s · 1r · section. [receipt](../../evidence/f2/runs/lever-zoox/opus.json) |
| ramp | - · - | 9/9 · 0/0 | 331 / 22161 / 964 | Load 1 · 4/6 · 2 questions · 0.07 / 1.94 / 0.06 / 2.07 s · 1r · section. [receipt](../../evidence/f2/runs/ashby-ramp/local.json) | Load 2 · 4/6 · 2 questions · 0.05 / 0.00 / 0.18 / 0.23 s · 0r · whole. [receipt](../../evidence/f2/runs/ashby-ramp/cache.json) | Load 3 · 4/6 · 2 questions · 0.05 / 3.81 / 0.06 / 3.92 s · 1r · section. [receipt](../../evidence/f2/runs/ashby-ramp/opus.json) |
| flatpickr | 0/1 · 0/1 | 1/1 · 0/0 | 1999 / 60098 / 5359 | Load 1 · 1/1 · 0 questions · 0.23 / 0.00 / 0.11 / 0.34 s · 0r · whole. [receipt](../../evidence/f2/runs/custom-flatpickr/local.json) | Load 2 · 1/1 · 0 questions · 0.18 / 0.00 / 0.08 / 0.27 s · 0r · whole. [receipt](../../evidence/f2/runs/custom-flatpickr/cache.json) | Load 3 · 1/1 · 0 questions · 0.32 / 0.00 / 0.09 / 0.42 s · 0r. [receipt](../../evidence/f2/runs/custom-flatpickr/opus.json) |
| cloudflare | - · - | 14/14 · 3/3 | 299 / 43274 / 4850 | Load 1 · 6/15 · 0 questions · 0.19 / 0.70 / 0.65 / 1.55 s · 1r · section. [receipt](../../evidence/f2/runs/greenhouse-cloudflare/local.json) | Load 2 · 6/15 · 0 questions · 0.12 / 0.00 / 0.41 / 0.54 s · 0r · whole. [receipt](../../evidence/f2/runs/greenhouse-cloudflare/cache.json) | Load 3 · 7/15 · 0 questions · 0.15 / 3.60 / 0.44 / 4.20 s · 1r · section. [receipt](../../evidence/f2/runs/greenhouse-cloudflare/opus.json) |
| cmgx | - · - | 13/13 · 0/0 | 242 / 223205 / 668 | Load 1 · 12/13 · 0 questions · 0.45 / 0.34 / 0.17 / 0.96 s · 1r · section. [receipt](../../evidence/f2/runs/lever-cmgx/local.json) | Load 2 · 12/13 · 0 questions · 0.46 / 0.00 / 0.16 / 0.62 s · 0r · whole. [receipt](../../evidence/f2/runs/lever-cmgx/cache.json) | Load 3 · 10/11 · 2 questions · 0.55 / 3.74 / 0.16 / 4.45 s · 1r · section. [receipt](../../evidence/f2/runs/lever-cmgx/opus.json) |
| linear | - · - | 9/9 · 0/0 | 251 / 21567 / 790 | Load 1 · 8/9 · 0 questions · 0.08 / 0.71 / 0.11 / 0.90 s · 1r. [receipt](../../evidence/f2/runs/ashby-linear/local.json) | Load 2 · 8/9 · 0 questions · 0.04 / 0.00 / 0.11 / 0.16 s · 0r · whole. [receipt](../../evidence/f2/runs/ashby-linear/cache.json) | Load 3 · 7/8 · 1 questions · 0.04 / 6.39 / 0.11 / 6.54 s · 1r. [receipt](../../evidence/f2/runs/ashby-linear/opus.json) |
| Facebook | 4/7 · 4/7 | 6/6 · 0/2 | 87 / 1638 / 123 | Load 2 · 7/7 · 0 questions · 0.01 / 0.00 / 0.05 / 0.06 s · 0r. [receipt](../../evidence/f2/runs/offline-facebook/local.json) | Load 3 · 7/7 · 0 questions · 0.01 / 0.00 / 0.05 / 0.05 s · 0r · whole. [receipt](../../evidence/f2/runs/offline-facebook/cache.json) | - |
| datadog | 6/11 · 0/11 | 25/25 · 8/8 | 383 / 38697 / 1186 | Load 1 · 8/19 · 6 questions · 0.14 / 1.59 / 0.61 / 2.34 s · 1r · section. [receipt](../../evidence/f2/runs/greenhouse-datadog/local.json) | Load 2 · 8/19 · 6 questions · 0.14 / 0.00 / 0.50 / 0.63 s · 0r · whole. [receipt](../../evidence/f2/runs/greenhouse-datadog/cache.json) | Load 3 · 8/20 · 5 questions · 0.24 / 5.10 / 0.65 / 6.00 s · 1r · section. [receipt](../../evidence/f2/runs/greenhouse-datadog/opus.json) |
| catena-clearing | - · - | 9/9 · 0/0 | 106 / 215544 / 404 | Load 1 · 8/9 · 0 questions · 0.50 / 0.31 / 0.14 / 0.95 s · 1r · section. [receipt](../../evidence/f2/runs/lever-catena-clearing/local.json) | Load 2 · 8/9 · 0 questions · 0.53 / 0.00 / 0.14 / 0.67 s · 0r · whole. [receipt](../../evidence/f2/runs/lever-catena-clearing/cache.json) | Load 3 · 8/9 · 0 questions · 0.48 / 4.12 / 0.14 / 4.74 s · 1r · section. [receipt](../../evidence/f2/runs/lever-catena-clearing/opus.json) |
| cursor | - · - | 0/0 · 0/0 | 50 / 4370 / 167 | Load 1 · HTTP 404. [receipt](../../evidence/f2/runs/ashby-cursor/local.json) | Load 2 · HTTP 404. [receipt](../../evidence/f2/runs/ashby-cursor/cache.json) | Load 3 · HTTP 404. [receipt](../../evidence/f2/runs/ashby-cursor/opus.json) |
| Poshmark | 4/6 · 0/6 | 6/6 · 2/2 | 135 / 1628 / 240 | Load 2 · 6/6 · 0 questions · 0.01 / 0.00 / 0.05 / 0.07 s · 0r. [receipt](../../evidence/f2/runs/offline-poshmark/local.json) | Load 3 · 6/6 · 0 questions · 0.01 / 0.00 / 0.04 / 0.05 s · 0r · whole. [receipt](../../evidence/f2/runs/offline-poshmark/cache.json) | - |
| mongodb | 6/12 · - | 25/25 · 7/7 | 453 / 41261 / 1343 | Load 1 · 8/18 · 8 questions · 0.20 / 1.97 / 0.65 / 2.82 s · 1r · section. [receipt](../../evidence/f2/runs/greenhouse-mongodb/local.json) | Load 2 · 8/18 · 8 questions · 0.10 / 0.00 / 0.55 / 0.65 s · 0r · whole. [receipt](../../evidence/f2/runs/greenhouse-mongodb/cache.json) | Load 3 · 8/16 · 10 questions · 0.15 / 3.93 / 0.51 / 4.59 s · 1r · section. [receipt](../../evidence/f2/runs/greenhouse-mongodb/opus.json) |
| ro | - · - | 13/13 · 0/2 | 353 / 225277 / 1108 | Load 1 · 13/14 · 0 questions · 0.56 / 0.46 / 0.17 / 1.18 s · 1r · section. [receipt](../../evidence/f2/runs/lever-ro/local.json) | Load 2 · 13/14 · 0 questions · 0.57 / 0.00 / 0.17 / 0.73 s · 0r · whole. [receipt](../../evidence/f2/runs/lever-ro/cache.json) | Load 3 · 12/13 · 1 questions · 0.53 / 3.96 / 0.17 / 4.66 s · 1r · section. [receipt](../../evidence/f2/runs/lever-ro/opus.json) |
| modal | - · - | 4/4 · 0/0 | 175 / 16370 / 489 | Load 1 · 4/4 · 0 questions · 0.03 / 0.38 / 0.09 / 0.51 s · 1r. [receipt](../../evidence/f2/runs/ashby-modal/local.json) | Load 2 · 4/4 · 0 questions · 0.07 / 0.00 / 0.08 / 0.14 s · 0r · whole. [receipt](../../evidence/f2/runs/ashby-modal/cache.json) | Load 3 · 2/3 · 0 questions · 0.03 / 3.84 / 0.04 / 3.90 s · 1r. [receipt](../../evidence/f2/runs/ashby-modal/opus.json) |
| okta | - · - | 21/21 · 5/5 | 408 / 42296 / 3133 | Load 1 · 6/16 · 6 questions · 0.16 / 3.85 / 0.50 / 4.51 s · 1r · section. [receipt](../../evidence/f2/runs/greenhouse-okta/local.json) | Load 2 · 6/16 · 6 questions · 0.11 / 0.00 / 0.47 / 0.58 s · 0r · whole. [receipt](../../evidence/f2/runs/greenhouse-okta/cache.json) | Load 3 · 7/16 · 6 questions · 0.11 / 7.74 / 0.53 / 8.39 s · 1r · section. [receipt](../../evidence/f2/runs/greenhouse-okta/opus.json) |
| sep | - · - | 16/16 · 0/6 | 484 / 221307 / 1768 | Load 1 · 14/16 · 0 questions · 0.56 / 1.16 / 0.18 / 1.91 s · 1r · section. [receipt](../../evidence/f2/runs/lever-sep/local.json) | Load 2 · 14/16 · 0 questions · 0.47 / 0.00 / 0.19 / 0.66 s · 0r · whole. [receipt](../../evidence/f2/runs/lever-sep/cache.json) | Load 3 · 6/8 · 8 questions · 0.49 / 4.37 / 0.14 / 5.01 s · 1r · section. [receipt](../../evidence/f2/runs/lever-sep/opus.json) |
| cohere | - · - | 7/7 · 0/0 | 322 / 21589 / 982 | Load 1 · 8/8 · 0 questions · 0.06 / 0.80 / 0.21 / 1.08 s · 1r · section. [receipt](../../evidence/f2/runs/ashby-cohere/local.json) | Load 2 · 8/8 · 0 questions · 0.13 / 0.00 / 0.17 / 0.29 s · 0r · whole. [receipt](../../evidence/f2/runs/ashby-cohere/cache.json) | Load 3 · 8/8 · 0 questions · 0.05 / 3.89 / 0.14 / 4.09 s · 1r · section. [receipt](../../evidence/f2/runs/ashby-cohere/opus.json) |
| reddit | - · - | 31/31 · 11/11 | 527 / 44281 / 3011 | Load 1 · 9/19 · 14 questions · 0.15 / 1.65 / 0.60 / 2.40 s · 1r · section. [receipt](../../evidence/f2/runs/greenhouse-reddit/local.json) | Load 2 · 9/19 · 14 questions · 0.14 / 0.00 / 0.63 / 0.78 s · 0r · whole. [receipt](../../evidence/f2/runs/greenhouse-reddit/cache.json) | Load 3 · 9/20 · 13 questions · 0.16 / 4.94 / 0.75 / 5.85 s · 1r · section. [receipt](../../evidence/f2/runs/greenhouse-reddit/opus.json) |
| infinit | - · - | 16/16 · 0/0 | 291 / 226125 / 1150 | Load 1 · 15/16 · 0 questions · 0.56 / 0.82 / 0.17 / 1.56 s · 1r · section. [receipt](../../evidence/f2/runs/lever-infinit/local.json) | Load 2 · 15/16 · 0 questions · 0.53 / 0.00 / 0.17 / 0.70 s · 0r · whole. [receipt](../../evidence/f2/runs/lever-infinit/cache.json) | Load 3 · 10/11 · 6 questions · 0.59 / 4.43 / 0.17 / 5.19 s · 1r · section. [receipt](../../evidence/f2/runs/lever-infinit/opus.json) |
| elevenlabs | - · - | 7/7 · 0/0 | 534 / 22793 / 1072 | Load 1 · 4/6 · 0 questions · 0.06 / 1.06 / 0.09 / 1.21 s · 1r · section. [receipt](../../evidence/f2/runs/ashby-elevenlabs/local.json) | Load 2 · 4/6 · 0 questions · 0.06 / 0.00 / 0.09 / 0.15 s · 0r · whole. [receipt](../../evidence/f2/runs/ashby-elevenlabs/cache.json) | Load 3 · 6/7 · 0 questions · 0.06 / 3.97 / 0.14 / 4.17 s · 1r · section. [receipt](../../evidence/f2/runs/ashby-elevenlabs/opus.json) |
| robinhood | - · - | 33/33 · 11/11 | 541 / 43253 / 3747 | Load 1 · 8/29 · 5 questions · 0.20 / 2.00 / 1.13 / 3.33 s · 1r · section. [receipt](../../evidence/f2/runs/greenhouse-robinhood/local.json) | Load 2 · 8/29 · 5 questions · 0.24 / 0.00 / 1.08 / 1.32 s · 0r · whole. [receipt](../../evidence/f2/runs/greenhouse-robinhood/cache.json) | Load 3 · 8/20 · 14 questions · 0.23 / 8.65 / 0.64 / 9.52 s · 1r · section. [receipt](../../evidence/f2/runs/greenhouse-robinhood/opus.json) |

## Five questions

### 1. Time to a filled, proven form

Six Qwen-pass misses reached full proof. Three called the model and took 0.509 s, 1.076 s and 1.704 s. The other three were jQuery UI and the two marketplace fixtures. Twenty-one of 27 misses finished processing under 3 s, including the six complete fills. F1 completed zero Qwen fills. Three Opus jobs and one date demo reached full proof in F2. F1's three Opus successes were all demos or fixtures. The page-ready clock excludes benchmark-only token and accessibility diagnostics. The navigation-to-end clock includes them. [F2 timings](../../evidence/f2/summary.json), [F1 timings](../../evidence/summary.json)

| Sample | F1 n | F1 navigation to end | F1 ready to proof | F2 n | F2 navigation to end | F2 ready to proof | F2 observe | F2 model | F2 actions and proof |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Qwen attempts | 9 | 7.38 / 59.42 | 7.34 / 58.63 | 28 | 2.82 / 5.22 | 1.63 / 4.51 | 0.178 / 0.565 | 1.11 / 3.85 | 0.171 / 0.651 |
| Qwen misses with full proof | 0 | - | - | 6 | 1.31 / 3.16 | 0.287 / 1.704 | 0.023 / 0.113 | 0.190 / 1.435 | 0.073 / 0.206 |
| Opus attempts | 7 | 14.29 / 30.59 | 14.25 / 24.04 | 25 | 6.53 / 10.18 | 5.19 / 9.47 | 0.154 / 0.591 | 4.43 / 8.47 | 0.189 / 0.700 |
| Opus full proof | 3 | 6.47 / 8.97 | 5.56 / 8.92 | 4 | 6.98 / 8.36 | 5.23 / 6.55 | 0.087 / 0.321 | 4.99 / 6.25 | 0.167 / 0.215 |

Times are median and p90 in seconds. The Qwen miss sample started at a median 1-minute load average of 2.87 and median I/O pressure of 2.63% some avg10. Opus attempts started at 2.46 and 7.72%. The corresponding p90s were 3.15 and 23.23% for Qwen and 3.39 and 64.15% for Opus. [Host samples](../../evidence/f2/summary.json)

| Model calls | F1 calls and median / p90 | F2 calls and median / p90 |
| --- | ---: | ---: |
| Qwen3 4B | 27 at 1.83 / 3.69 s | 24 at 1.51 / 3.85 s |
| Opus 5.5 CLI | 16 at 5.00 / 7.40 s | 24 at 4.69 / 8.47 s |
| Median and p90 calls per attempted form | 3 / 3 for both models | 1 / 1 for both models |

Qwen3 4B's server reached health in 16.07 s in F2, versus 2.12 s for the successful F1 startup. The F2 constrained warmup took another 0.146 s. F1's first Stripe request took 53.65 s. The F2 Opus `OK` probe took 5.864 s from the caller. Claude reported 4.394 s inside the CLI and 2.379 s in the API. The difference was 2.015 s inside the CLI plus 1.470 s between the caller and the CLI's clock, or 3.485 s total outside the API in that sample. F1's trivial call reported 3.219 s inside the CLI and 2.584 s in the API, a 0.635 s difference. The Opus server's weight load time is unavailable through the CLI. [F2 Qwen load](../../evidence/f2/local-load.json), [warmup](../../evidence/f2/local-warmup.json), [F1 Qwen load](../../evidence/local-load.json), [F1 Stripe](../../evidence/runs/greenhouse-stripe/local.json), [F2 Opus probe](../../evidence/f2/opus-preflight.json), [F1 Opus probe](../../evidence/opus-preflight.json)

Qwen3.5 4B Q4_K_M was the alternate. Its 2.78 GB quantized weights and reported instruction-following scores made it a candidate for the RTX 2070 Super's 5,252 MiB free before startup. In the nine saved requests, Qwen3.5 agreed with Opus on 103 of 158 answers, compared with 62 of 158 for Qwen3. Qwen3.5 took 1.65 s median and 7.34 s p90, compared with 1.94 s and 4.97 s for Qwen3 on those same requests. A single Palantir form accounts for 35 of the 41 extra agreements. The comparison measured binding on saved requests. It used no extra page loads, and Opus agreement is a proxy for quality. Qwen3.5 occupied about 2,953 MiB of GPU memory above the preflight reading. It took 55.86 s to reach health and 13.96 s for the warmup. Both model servers stopped, and the alternate run returned the GPU to 2,937 MiB in use. [Qwen model card](https://huggingface.co/Qwen/Qwen3.5-4B), [quantized weights](https://huggingface.co/SoAIHQ/Qwen3.5-4B-GGUF), [paired receipts](../../evidence/f2/model-comparison.json), [Qwen3 shutdown](../../evidence/f2/local-stop.json)

### 2. View size and control coverage

The F1 view used 618 median tokens, compared with 383 in F2. HTML used 34,751 and 42,296, respectively. AX used 1,938 and 1,484. The median paired HTML-to-view ratio grew from 35.61× to 91.08×. AX-to-view grew from 2.56× to 3.11×. The F1 comparison had 10 forms and the F2 comparison had 29. All counts use `o200k_base`. [F1 token statistics](../../evidence/summary.json), [F2 token statistics](../../evidence/f2/summary.json)

| Metric | F1 | F2 |
| --- | ---: | ---: |
| View tokens, median / p90 | 618 / 1,027 | 383 / 954 |
| HTML tokens, median / p90 | 34,751 / 60,098 | 42,296 / 226,125 |
| AX tokens, median / p90 | 1,938 / 5,359 | 1,484 / 4,850 |
| HTML-to-view ratio, median / p90 | 35.61× / 98.63× | 91.08× / 777.06× |
| AX-to-view ratio, median / p90 | 2.56× / 6.16× | 3.11× / 10.64× |
| Present inventory controls caught | 176/176 | 473/473 |
| Present controls without a role / name | 103 / 106 | 72 / 95 |

F1's AX audit omitted some iframe subtrees. F2 ran the per-frame audit. The coverage counts say that the emitted view caught the independently inventoried control. A control can still be duplicated by the binder or fail to accept a value. [F1 audit](REPORT-F1.md), [F2 coverage](../../evidence/f2/summary.json), [iframe test](../../test/compiler.test.mjs)

### 3. Cache-hit time to proven

Twenty-nine of 29 available replay pages hit the whole-form cache, compared with 3 of 8 eligible pages in F1. The repeated Cursor 404 had no form to bind. All replay visits made zero model calls. The median of all F2 hits was 0.617 s and the p90 was 1.062 s, versus 0.100 s and 0.284 s for F1's three hits. All seven F2 complete hits finished under 1 s after page ready, with a 0.144 s median and 0.375 s p90. Including navigation and diagnostics, the same seven took 1.102 s median and 2.159 s p90, versus 0.497 s for F1's sole complete hit. [F2 replay timings](../../evidence/f2/summary.json), [F1 replay timings](../../evidence/summary.json)

Section reuse starts on the first pass when a different company has the same applicant, document or link section. The rates below count every later company in the pass, including Cursor. [F2 cross-company receipts](../../evidence/f2/summary.json), [F1 plan summary](../../evidence/summary.json)

| System | F1 cross-company hits | F2 later companies with a section hit |
| --- | ---: | ---: |
| Greenhouse | 0 | 7/8, 88% |
| Lever | 0 | 6/7, 86% |
| Ashby | 0 | 4/7, 57% |

### 4. Field proof by kind

The main table counts fields with a supplied value in the receipt. The inventory-only check reads against the independent F1-style keys and ignores new model assignments. It produced 175/241 for Qwen, 165/227 for Opus and 174/242 for cache. Both methods put F2 below 80%. Proof is a read-back of the assigned value. It can accept a wrong assignment, such as an unrelated yes/no answer bound to a checkbox. This affected the raw Qwen counts on Palantir. [F2 audit and field receipts](../../evidence/f2/summary.json), [Palantir Qwen](../../evidence/f2/runs/lever-palantir/local.json), [Palantir Opus](../../evidence/f2/runs/lever-palantir/opus.json), [F1 field counts](../../evidence/summary.json)

| Kind | F1 Qwen | F2 Qwen | F1 Opus | F2 Opus | F1 cache | F2 cache |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Text | 25/28 | 173/224 | 18/20 | 151/195 | 2/4 | 173/224 |
| Custom dropdown | 0/19 | 5/47 | 4/10 | 1/40 | 1/2 | 5/47 |
| Native dropdown | 0/1 | 5/10 | 0/1 | 2/4 | 0/0 | 5/11 |
| File upload | 2/6 | 18/35 | 3/4 | 17/35 | 1/1 | 17/35 |
| Date picker | 0/2 | 2/2 | 2/2 | 1/1 | 1/2 | 2/2 |
| Toggle | 1/2 | 39/42 | 0/1 | 9/10 | 0/0 | 39/42 |
| Radio group | 0/0 | 9/12 | 0/0 | 1/4 | 0/0 | 9/12 |
| Rich text | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 |
| Other | 0/1 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 |
| Total | 28/59 | 251/372 | 27/38 | 182/289 | 5/9 | 250/373 |

F2 records unanswered required fields in each receipt's `needs` array. For example, Figma asks "Why do you want to join Figma? *", Datadog asks "Please select all the languages you speak fluently. *", and MongoDB asks "What college/university do you attend? *". F2 recorded 107 unanswered entries in the Qwen pass, 107 on cache replay and 179 in the Opus pass. These are raw receipt counts. Some picker helper controls and checkbox choices appeared under a question for the same field. The later grouping check turned Stripe's country checkbox list into one question and reports the IDs of unlabelled required controls. F1 did not aggregate required questions separately. [F2 required questions](../../evidence/f2/summary.json), [Figma](../../evidence/f2/runs/greenhouse-figma/opus.json), [Datadog](../../evidence/f2/runs/greenhouse-datadog/opus.json), [MongoDB](../../evidence/f2/runs/greenhouse-mongodb/opus.json), [Stripe grouping check](../../evidence/f2/verification/runs/greenhouse-stripe/cache.json)

### 5. The timing, proof and reuse targets

Observe and infer stayed under 2 s on all 85 F2 visits and all 51 measured F1 visits. Its median and p90 were 0.154 s and 0.565 s in F2, compared with 0.129 s and 0.410 s in F1. F2 met the 3 s median on complete misses and the 1 s median on cache hits. It also met the 50% section reuse target on each ATS. It proved only 67% of the fillable fields the Qwen pass counted, and the independent check reached 73%. Three live forms reached full proof under 10 s with Qwen and three with Opus. F1 reached that threshold on zero live forms. Ten seconds is still unproven for most forms. [F2 target counts](../../evidence/f2/summary.json), [F1 target counts](../../evidence/summary.json)

## Widget recipes

| Family | Opener | How the runtime finds and proves the option |
| --- | --- | --- |
| Native select | Native value setter after a unique option match | Reads `select.options`, then the selected label. Used on Lever. [Lever receipt](../../evidence/f2/runs/lever-palantir/local.json), [saved recipes](../../evidence/f2/recipes-local.json) |
| Facebook | Click the observed combobox | Diffs newly visible dialog rows for Category and listbox options for Condition. Reads the selected text and fills the SKU when Category reveals it. [Replay](../../evidence/f2/runs/offline-facebook/cache.json) |
| Poshmark | Click the dropdown selector | Diffs the newly visible menu links. Repeats after the category opens its sublist, then reads the full category path. [Replay](../../evidence/f2/runs/offline-poshmark/cache.json) |
| jQuery UI and flatpickr | Set the date through the picker | Calls the widget's date setter and reads the input. [jQuery UI](../../evidence/f2/runs/custom-jqueryui/cache.json), [flatpickr](../../evidence/f2/runs/custom-flatpickr/cache.json) |
| Select2 | Mouse down on the visible proxy, mouse up on the matched option | Finds the new listbox, searches in the popup and reads the backing select. The live demo failed in the benchmark. The revised runtime proved the field offline with Select2 4.0.13. [Live receipt](../../evidence/f2/runs/custom-select2/cache.json), [library check](../../evidence/f2/select2-library-check.json) |
| Greenhouse and react-select | Click the scoped flyout toggle or send ArrowDown to the focused react-select input through CDP | Looks for new options in the controlled listbox. The final Waymo check selected United States for the phone-country picker and read back the +1 prefix. Two other pickers opened and showed Loading or No options. [Regression](../../test/compiler.test.mjs), [Waymo receipt](../../evidence/f2/verification/waymo-cdp-keyboard.json) |
| Ashby and Lever custom | Click the observed combobox with a mouse-down fallback | Uses newly visible options in the owning popup. The measured runs produced no distinct saved recipe for either ATS. [Runtime](../../src/act.mjs), [saved recipes](../../evidence/f2/recipes-local.json) |

## What breaks the fast path

- **Greenhouse dropdowns.** F2 still missed 42 of 47 custom dropdown fields in the Qwen pass, compared with 19 of 19 in F1. Tests proved the marketplace and Select2 patterns. Live Greenhouse controls often yielded no eligible options. The final Waymo check proved one phone-country selection and left two other pickers unproven. [F2 field counts](../../evidence/f2/summary.json), [Waymo check](../../evidence/f2/verification/waymo-cdp-keyboard.json), [F1 field counts](../../evidence/summary.json)
- **Widget helpers and generic answers.** Stripe and Palantir exposed lists of checkboxes that the measured binder treated as individual required questions. Qwen sometimes reused a profile answer across the list. The revised binder groups question-level checkbox lists and filters duplicate controls beside Greenhouse pickers. The revised binder recorded Stripe's list of work countries once on the pilot posting. The published corpus and the follow-up used different Stripe postings. [Corpus Stripe](../../evidence/f2/runs/greenhouse-stripe/local.json), [pilot Stripe](../../evidence/f2/verification/runs/greenhouse-stripe/cache.json), [grouping regression](../../test/compiler.test.mjs)
- **Upload lifecycle.** Qwen missed 17 of 35 upload proofs, compared with 4 of 6 in F1. Thirteen F2 file controls went missing by final proof. A site may swap the file input for a pending upload or an error after the fence blocks transfer. [F2 failure rows](../../evidence/f2/summary.json), [Figma write audit](../../evidence/f2/runs/greenhouse-figma/local.json), [F1 counts](../../evidence/summary.json)
- **Load and CLI variance.** Qwen finished 21 of 27 misses under 3 s and Opus finished 24 of 25 attempts under 10 s. The Palantir and Stripe maps used many output tokens. Opus spent 3.485 s outside its API on the trivial F2 call. [Model timings](../../evidence/f2/summary.json), [Palantir map](../../evidence/f2/runs/lever-palantir/local.json), [Opus probe](../../evidence/f2/opus-preflight.json)

## What to build next

1. Recheck Greenhouse with the CDP opener on fresh postings. Record which menus have local options and which wait for a server response. [Failure rows](../../evidence/f2/summary.json)
2. Audit data-key meaning on an independently labelled set of screening questions. Qwen3.5 increased Opus agreement from 62 to 103 of 158, with most of the gain on Palantir. Include grouped and conditional questions before choosing the local model. [Paired requests](../../evidence/f2/model-comparison.json)
3. Track the local file selection and the site's post-selection state. Thirteen Qwen file controls vanished before final read-back. [File outcomes](../../evidence/f2/summary.json)

## Model view example

Facebook's F2 view used 87 tokens and 353 bytes. F1 used 93 tokens for the same fixture. The underlying HTML used 1,638 tokens and 6,515 bytes in both runs. AX used 123 tokens in both. The F2 category choice revealed SKU, which the runtime bound and proved without a model. [F2 cold receipt](../../evidence/f2/runs/offline-facebook/local.json), [F1 receipt](../../evidence/runs/offline-facebook/opus.json)

```text
# Marketplace
1 file image/*,image/heif,image/heic
2 file video/*
3 button Add photos or drag and drop
4 button Add video or drag and drop
5 text Title
6 text Price
7 dropdown Category
8 dropdown Condition
9 text Description
10 button More details Attract more interest by including more details.
# Page
11 button [STOP] Next
12 button [STOP] Save draft
```

## Commits

- `4da5c00` contains the engine and runner used for the measured corpus.
- A follow-up commit contains the picker and label fixes, the benchmark report, and the evidence. The final headless regression run covered 12 checks. [Test log](../../evidence/f2/tests.log), [test timing](../../evidence/f2/test-timing.json), [F2 summary](../../evidence/f2/summary.json)
