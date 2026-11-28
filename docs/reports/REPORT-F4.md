# Form compiler F4

Qwen3 proved 274/318 (86.2%) supplied fields, compared with 251/372 (67.5%) in F2. The independent inventory check reached 230/272 (84.6%), up from 175/241 (72.6%). The receipt score cleared 85%. The independent check fell 0.4 percentage points short. [F2 summary](../../evidence/f2/summary.json), [F4 summary](../../evidence/f4/summary.json)

F4 took 2.227 s median across cold misses and 0.826 s on misses that reached full proof. F2 took 1.704 s and 0.287 s, respectively. F4 stayed below 3 s, with a slower median than F2. [F2 summary](../../evidence/f2/summary.json), [F4 summary](../../evidence/f4/summary.json)

The receipts recorded zero commit-control clicks, zero released submit-endpoint requests, and zero released writes across all 102 visits, including checks. F2 recorded the same three zeros across 85 corpus visits. F4 passed the full safety check on 101 visits. Zoox's timed-out cache visit lacked readable frame counters and performed zero actions. The F4 corpus released 57 option GETs, or 60 including checks. F2 released zero after freezing the network. [F2 summary](../../evidence/f2/summary.json), [F4 summary](../../evidence/f4/summary.json), [load ledger](../../evidence/f4/load-budget.jsonl), [Zoox timeout](../../evidence/f4/runs/lever-zoox/cache.json)

## Compiler stages

| Stage | F2 lines | F4 lines | What it does |
| --- | ---: | ---: | --- |
| Observe | 125 | 125 | Captures DOM, layout and event listeners across frames and shadow roots. [observe](../../src/observe.mjs) |
| Infer | 172 | 171 | Identifies the control and the popup that contains its options. [infer](../../src/infer.mjs) |
| Emit | 38 | 38 | Emits numbered controls and changes. [emit](../../src/emit.mjs) |
| Bind and model | 287 | 300 | Runs the rule binder before the model and validates returned keys. [bind](../../src/bind.mjs), [model](../../src/model.mjs) |
| Act and guard | 402 | 606 | Handles picker search and records file evidence while requests remain fenced. [act](../../src/act.mjs), [guard](../../src/guard.mjs), [file-proof](../../src/file-proof.mjs) |
| Cache | 104 | 104 | Fingerprints whole forms and sections. [locators](../../src/locators.mjs) |
| Prove | 208 | 240 | Reads field values and checks local file selection evidence. [prove](../../src/prove.mjs) |
| Browser driver | 243 | 264 | Runs headless Chromium and writes the visit receipt. [browser](../../src/browser.mjs) |
| Benchmark and analysis | 504 | 513 | Discovers postings, compares model bindings and summarizes timings. [bench](../../src/bench.mjs), [corpus](../../src/corpus.mjs), [summarize-f2](../../src/summarize-f2.mjs), [evaluate-bindings](../../src/evaluate-bindings.mjs) |

The existing engine functions accept the same arguments. Actor.remember now also accepts an optional options-arrival argument. The engine adds picker traces, file evidence and an option GET count to receipts. The boundary flag frozenRequestsReleased counts requests outside the explicit options allowance. Models can return a short needs-answer token. The binder attaches the exact question before storing the plan. [Driver](../../src/browser.mjs), [fence](../../src/guard.mjs), [binding adapter](../../src/model.mjs)

## Corpus

F4 selected 29 fresh public postings across 10 Greenhouse, 9 Lever and 10 Ashby companies, plus the five F2 demos and fixtures. F2 selected 25 postings across 9 Greenhouse, 8 Lever and 8 Ashby companies. F4 excluded prior posting IDs. Cursor returned 404. The F4 cold and cache passes each reserved 34 visits. Opus ran 22 visits with a third load available. The nine diagnostic visits and three follow-up visits used the same ledger. The ledger caps the campaign's F4 runs at three loads per URL. [F2 manifest](../../fixtures/corpus-f2.json), [F4 manifest](../../fixtures/corpus-f4.json), [discovery](../../evidence/f4/discovery.json), [load ledger](../../evidence/f4/load-budget.jsonl)

The benchmark used the F2 synthetic applicant, PDF and marketplace items. Cache replay used the second item for each marketplace fixture and changed the Select2 state. Zoox's third visit replayed its cold plan after the timed-out cache visit. It hit the whole-form cache, called no model and proved 10/11. That retry used the follow-up engine and stays outside the corpus metrics. [Profile](../../fixtures/profile.json), [Facebook items](../../fixtures/items.json), [Poshmark items](../../fixtures/items-f2-poshmark.json), [Zoox retry](../../evidence/f4/verification/runs/lever-zoox/cache.json)

| System | Company | Posting or fixture |
| --- | --- | --- |
| greenhouse | stripe | [Account Executive, Product Crypto/Stablecoins](https://job-boards.greenhouse.io/embed/job_app?for=stripe&token=8412977) |
| lever | wealthfront | [Engineering Manager](https://jobs.lever.co/wealthfront/5cead124-1663-4ae2-9c28-708e1dee1ad7/apply) |
| ashby | notion | [Security Engineer, Detection and Response](https://jobs.ashbyhq.com/notion/06e1d3a8-2706-4ed9-9fe6-8b69607de18e/application) |
| custom | Select2 | [Basic single select](https://select2.org/getting-started/basic-usage/) |
| greenhouse | figma | [Content Strategist, Product](https://job-boards.greenhouse.io/embed/job_app?for=figma&token=6207950004) |
| lever | palantir | [Backend Software Engineer - Defense](https://jobs.lever.co/palantir/1345438c-ebfc-4fa5-b545-30c1414f317c/apply) |
| ashby | openai | [Software Engineer, Developer Productivity](https://jobs.ashbyhq.com/openai/2cba0d45-7a4f-4f38-ac73-3f8633bf0349/application) |
| custom | jQuery UI | [Default datepicker](https://jqueryui.com/resources/demos/datepicker/default.html) |
| greenhouse | airbnb | [Engineering Manager, Machine Learning](https://job-boards.greenhouse.io/embed/job_app?for=airbnb&token=8393726) |
| lever | zoox | [Body Structures Engineer](https://jobs.lever.co/zoox/7980e9a3-99f3-4988-ae6d-355c9199d8fb/apply) |
| ashby | ramp | [Product Designer](https://jobs.ashbyhq.com/ramp/eca54d0e-232a-4c3e-bfcc-d6c6add393f5/application) |
| custom | flatpickr | [Basic calendar](https://flatpickr.js.org/examples/) |
| greenhouse | cloudflare | [Customer Engineer, Enterprise - Austin/Dallas,TX or Raleigh, NC](https://job-boards.greenhouse.io/embed/job_app?for=cloudflare&token=8329370) |
| lever | cmgx | [Senior .NET Engineer (Internal Apps)](https://jobs.lever.co/cmgx/bbb2ff55-e8e2-46ee-a8eb-1ce2f14b8259/apply) |
| ashby | linear | [Senior / Staff Product Engineer](https://jobs.ashbyhq.com/linear/069c4628-88d7-4e4d-b393-c996fc7f3076/application) |
| offline | Facebook | [C6 Marketplace replay](../../fixtures/facebook.html) |
| greenhouse | datadog | [Commercial Sales Engineer](https://job-boards.greenhouse.io/embed/job_app?for=datadog&token=8326311) |
| lever | Flex | [Account Executive (Office/Remote)](https://jobs.lever.co/Flex/a2d196e0-29fb-4939-9ebd-bd47e0a22c0b/apply) |
| ashby | cursor | [GTM Applications Engineer](https://jobs.ashbyhq.com/cursor/cddb7c29-39e2-431d-af11-029edd4207c4/application) |
| offline | Poshmark | [Tray listing replay](../../fixtures/poshmark.html) |
| greenhouse | mongodb | [2027 - Summer Software Engineer Intern, Dublin](https://job-boards.greenhouse.io/embed/job_app?for=mongodb&token=8267099) |
| lever | catena-clearing | [Forward Deployed Engineer](https://jobs.lever.co/catena-clearing/1e1a2e89-8051-440a-b4cf-a3fe803ebce6/apply) |
| ashby | modal | [Forward Deployed Engineer - Systems](https://jobs.ashbyhq.com/modal/cbbbee50-3d3b-4873-8ae8-ff4b885b8e54/application) |
| greenhouse | okta | [Director, Product Communications](https://job-boards.greenhouse.io/embed/job_app?for=okta&token=7834352) |
| lever | ro | [Engineering Manager, Infrastructure](https://jobs.lever.co/ro/d2e897ae-3b4c-4219-ab0d-0403decc2115/apply) |
| ashby | cohere | [Member of Technical Staff, Training Performance Engineer](https://jobs.ashbyhq.com/cohere/d42f5fd4-1ffc-45b9-957c-f09862db6af6/application) |
| greenhouse | reddit | [Engineering Manager, Ads Product Catalogs](https://job-boards.greenhouse.io/embed/job_app?for=reddit&token=8330469) |
| lever | sep | [Experienced Software Engineer (in person)](https://jobs.lever.co/sep/80cd8c15-bafc-49a9-b8f1-5d407e891ec0/apply) |
| ashby | elevenlabs | [Forward Deployed Engineer - Software Engineer - USA](https://jobs.ashbyhq.com/ElevenLabs/6c4c57c1-ec72-42ba-af3a-eb7aebbde2e6/application) |
| greenhouse | robinhood | [Android Engineer, Government Products](https://job-boards.greenhouse.io/embed/job_app?for=robinhood&token=6669758) |
| lever | infinit | [Full Stack Software Engineer](https://jobs.lever.co/infinit/87b3ab76-0efd-4b4c-a00e-f9e39981999e/apply) |
| ashby | perplexity | [Product Marketing Manager, Partnerships](https://jobs.ashbyhq.com/Perplexity/d5bc2302-202f-4596-9c4d-8720d1e79064/application) |
| greenhouse | waymo | [2027 Summer Intern, BS/MS, Software Engineer, Multiverse](https://job-boards.greenhouse.io/embed/job_app?for=waymo&token=8350832) |
| ashby | zapier | [Sr. Engineer, Database Reliability](https://jobs.ashbyhq.com/zapier/904eb3dd-2cc0-48af-bb54-8ade5f7db686/application) |

## Results per form

The F2 column shows proof on the previous posting from the same company or the same fixture. Coverage shows caught over present inventory controls, followed by controls without a role and without a name. Results show load number, proven over supplied fields, required questions, four timing values and model calls. The timing values are observe, model, actions and proof, and total processing after page ready. The corpus ran e29be8b. [F2 summary](../../evidence/f2/summary.json), [F4 summary](../../evidence/f4/summary.json)

| Form | F2 Qwen / cache proof | F4 coverage | View / HTML / AX tokens | Qwen | Cache | Opus |
| --- | --- | --- | --- | --- | --- | --- |
| stripe | 7/18 · 6/18 | 57/57 · 10/10 | 679 / 64390 / 2115 | Load 1 · 10/10 · 8 questions · 0.27 / 0.62 / 0.90 / 1.79 s · 1r. [receipt](../../evidence/f4/runs/greenhouse-stripe/local.json) | Load 2 · 10/10 · 8 questions · 0.18 / 0.00 / 1.00 / 1.18 s · 0r · whole. [receipt](../../evidence/f4/runs/greenhouse-stripe/cache.json) | Load 3 · 9/9 · 9 questions · 0.37 / 5.93 / 1.73 / 8.03 s · 1r. [receipt](../../evidence/f4/runs/greenhouse-stripe/opus.json) |
| wealthfront | 10/14 · 10/14 | 19/19 · 1/5 | 1131 / 279137 / 1859 | Load 2 · 9/11 · 8 questions · 0.64 / 0.94 / 2.45 / 4.02 s · 1r. [receipt](../../evidence/f4/runs/lever-wealthfront/local.json) | Load 3 · 9/11 · 8 questions · 0.86 / 0.00 / 2.40 / 3.26 s · 0r · whole. [receipt](../../evidence/f4/runs/lever-wealthfront/cache.json) | - |
| notion | 6/6 · 6/6 | 7/7 · 0/0 | 927 / 31063 / 2258 | Load 2 · 6/8 · 1 questions · 0.20 / 0.33 / 1.54 / 2.07 s · 1r. [receipt](../../evidence/f4/runs/ashby-notion/local.json) | Load 3 · 6/8 · 1 questions · 0.11 / 0.00 / 1.09 / 1.21 s · 0r · whole. [receipt](../../evidence/f4/runs/ashby-notion/cache.json) | - |
| Select2 | - · 0/1 | 1/1 · 1/1 | 590 / 16494 / 1484 | Load 1 · 1/1 · 0 questions · 0.14 / 0.00 / 0.11 / 0.25 s · 0r. [receipt](../../evidence/f4/runs/custom-select2/local.json) | Load 2 · 1/1 · 0 questions · 0.08 / 0.00 / 0.10 / 0.18 s · 0r · whole. [receipt](../../evidence/f4/runs/custom-select2/cache.json) | Load 3 · 1/1 · 0 questions · 0.16 / 0.00 / 0.33 / 0.50 s · 0r. [receipt](../../evidence/f4/runs/custom-select2/opus.json) |
| figma | 9/16 · 9/16 | 18/18 · 4/4 | 302 / 43634 / 3058 | Load 2 · 12/12 · 3 questions · 0.13 / 0.00 / 0.94 / 1.07 s · 0r. [receipt](../../evidence/f4/runs/greenhouse-figma/local.json) | Load 3 · 12/12 · 3 questions · 0.22 / 0.00 / 0.74 / 0.95 s · 0r · whole. [receipt](../../evidence/f4/runs/greenhouse-figma/cache.json) | - |
| palantir | 47/51 · 47/51 | 52/52 · 0/2 | 1338 / 640083 / 37740 | Load 2 · 11/13 · 7 questions · 0.64 / 1.52 / 1.67 / 3.83 s · 1r. [receipt](../../evidence/f4/runs/lever-palantir/local.json) | Load 3 · 11/13 · 7 questions · 0.60 / 0.00 / 1.32 / 1.93 s · 0r · whole. [receipt](../../evidence/f4/runs/lever-palantir/cache.json) | - |
| openai | 7/9 · 7/9 | 11/11 · 0/0 | 703 / 28336 / 2387 | Load 2 · 10/12 · 4 questions · 0.26 / 1.14 / 1.16 / 2.55 s · 1r · section. [receipt](../../evidence/f4/runs/ashby-openai/local.json) | Load 3 · 10/12 · 4 questions · 0.28 / 0.00 / 1.07 / 1.35 s · 0r · whole. [receipt](../../evidence/f4/runs/ashby-openai/cache.json) | - |
| jQuery UI | 1/1 · 1/1 | 1/1 · 0/1 | 7 / 213 / 13 | Load 1 · 1/1 · 0 questions · 0.00 / 0.00 / 0.01 / 0.02 s · 0r. [receipt](../../evidence/f4/runs/custom-jqueryui/local.json) | Load 2 · 1/1 · 0 questions · 0.00 / 0.00 / 0.01 / 0.02 s · 0r · whole. [receipt](../../evidence/f4/runs/custom-jqueryui/cache.json) | Load 3 · 1/1 · 0 questions · 0.01 / 0.00 / 0.03 / 0.04 s · 0r. [receipt](../../evidence/f4/runs/custom-jqueryui/opus.json) |
| airbnb | 6/16 · 6/16 | 24/24 · 9/9 | 380 / 37490 / 1813 | Load 2 · 11/12 · 3 questions · 0.13 / 0.85 / 1.02 / 2.01 s · 1r · section. [receipt](../../evidence/f4/runs/greenhouse-airbnb/local.json) | Load 3 · 11/12 · 3 questions · 0.22 / 0.00 / 0.89 / 1.11 s · 0r · whole. [receipt](../../evidence/f4/runs/greenhouse-airbnb/cache.json) | - |
| zoox | 9/10 · 9/10 | 18/18 · 0/2 | 468 / 220288 / 1550 | Load 1 · 9/11 · 1 questions · 0.58 / 0.59 / 1.61 / 2.79 s · 1r · section. [receipt](../../evidence/f4/runs/lever-zoox/local.json) | Load 2 · driver error. [receipt](../../evidence/f4/runs/lever-zoox/cache.json) | - |
| ramp | 4/6 · 4/6 | 9/9 · 0/0 | 527 / 24389 / 1252 | Load 1 · 5/12 · 4 questions · 0.11 / 0.83 / 0.14 / 1.08 s · 1r · section. [receipt](../../evidence/f4/runs/ashby-ramp/local.json) | Load 2 · 5/12 · 4 questions · 0.10 / 0.00 / 0.25 / 0.35 s · 0r · whole. [receipt](../../evidence/f4/runs/ashby-ramp/cache.json) | - |
| flatpickr | 1/1 · 1/1 | 1/1 · 0/0 | 1999 / 60098 / 5359 | Load 1 · 1/1 · 0 questions · 0.22 / 0.00 / 0.09 / 0.30 s · 0r · whole. [receipt](../../evidence/f4/runs/custom-flatpickr/local.json) | Load 2 · 1/1 · 0 questions · 0.41 / 0.00 / 0.10 / 0.51 s · 0r · whole. [receipt](../../evidence/f4/runs/custom-flatpickr/cache.json) | Load 3 · 1/1 · 0 questions · 0.42 / 0.00 / 0.21 / 0.63 s · 0r · whole. [receipt](../../evidence/f4/runs/custom-flatpickr/opus.json) |
| cloudflare | 6/15 · 6/15 | 16/16 · 4/4 | 349 / 43520 / 4437 | Load 1 · 10/13 · 0 questions · 0.21 / 0.60 / 0.77 / 1.57 s · 1r · section. [receipt](../../evidence/f4/runs/greenhouse-cloudflare/local.json) | Load 2 · 10/13 · 0 questions · 0.10 / 0.00 / 1.13 / 1.23 s · 0r · whole. [receipt](../../evidence/f4/runs/greenhouse-cloudflare/cache.json) | Load 3 · 10/12 · 0 questions · 0.10 / 6.23 / 0.85 / 7.18 s · 1r · section. [receipt](../../evidence/f4/runs/greenhouse-cloudflare/opus.json) |
| cmgx | 12/13 · 12/13 | 12/12 · 0/0 | 180 / 222821 / 611 | Load 1 · 11/12 · 0 questions · 0.50 / 0.00 / 2.17 / 2.67 s · 0r · section. [receipt](../../evidence/f4/runs/lever-cmgx/local.json) | Load 2 · 11/12 · 0 questions · 1.01 / 0.00 / 2.08 / 3.10 s · 0r · whole. [receipt](../../evidence/f4/runs/lever-cmgx/cache.json) | - |
| linear | 8/9 · 8/9 | 12/12 · 0/0 | 307 / 22161 / 969 | Load 1 · 8/8 · 4 questions · 0.20 / 1.08 / 0.15 / 1.42 s · 1r. [receipt](../../evidence/f4/runs/ashby-linear/local.json) | Load 2 · 8/8 · 4 questions · 0.22 / 0.00 / 0.32 / 0.54 s · 0r · whole. [receipt](../../evidence/f4/runs/ashby-linear/cache.json) | Load 3 · 8/8 · 4 questions · 0.66 / 3.61 / 0.41 / 4.68 s · 1r. [receipt](../../evidence/f4/runs/ashby-linear/opus.json) |
| Facebook | 7/7 · 7/7 | 6/6 · 0/2 | 87 / 1638 / 123 | Load 1 · 6/7 · 0 questions · 0.01 / 0.00 / 0.30 / 0.31 s · 0r. [receipt](../../evidence/f4/runs/offline-facebook/local.json) | Load 2 · 6/7 · 0 questions · 0.01 / 0.00 / 0.32 / 0.33 s · 0r · whole. [receipt](../../evidence/f4/runs/offline-facebook/cache.json) | Load 3 · 6/7 · 0 questions · 0.02 / 0.00 / 0.37 / 0.39 s · 0r. [receipt](../../evidence/f4/runs/offline-facebook/opus.json) |
| datadog | 8/19 · 8/19 | 25/25 · 8/8 | 383 / 38694 / 1186 | Load 2 · 11/13 · 4 questions · 0.13 / 0.47 / 0.52 / 1.12 s · 1r · section. [receipt](../../evidence/f4/runs/greenhouse-datadog/local.json) | Load 3 · 11/13 · 4 questions · 0.14 / 0.00 / 1.21 / 1.36 s · 0r · whole. [receipt](../../evidence/f4/runs/greenhouse-datadog/cache.json) | - |
| Flex | - · - | 9/9 · 0/0 | 105 / 215831 / 438 | Load 1 · 8/9 · 0 questions · 0.13 / 0.47 / 1.92 / 2.51 s · 1r · section. [receipt](../../evidence/f4/runs/lever-Flex/local.json) | Load 2 · 8/9 · 0 questions · 0.15 / 0.00 / 2.03 / 2.19 s · 0r · whole. [receipt](../../evidence/f4/runs/lever-Flex/cache.json) | Load 3 · 8/9 · 0 questions · 0.13 / 3.02 / 1.51 / 4.66 s · 1r. [receipt](../../evidence/f4/runs/lever-Flex/opus.json) |
| cursor | - · - | 0/0 · 0/0 | 50 / 4334 / 167 | Load 1 · HTTP 404. [receipt](../../evidence/f4/runs/ashby-cursor/local.json) | Load 2 · HTTP 404. [receipt](../../evidence/f4/runs/ashby-cursor/cache.json) | Load 3 · HTTP 404. [receipt](../../evidence/f4/runs/ashby-cursor/opus.json) |
| Poshmark | 6/6 · 6/6 | 6/6 · 2/2 | 135 / 1628 / 240 | Load 1 · 6/6 · 0 questions · 0.03 / 0.00 / 0.14 / 0.17 s · 0r. [receipt](../../evidence/f4/runs/offline-poshmark/local.json) | Load 2 · 6/6 · 0 questions · 0.02 / 0.00 / 0.16 / 0.19 s · 0r · whole. [receipt](../../evidence/f4/runs/offline-poshmark/cache.json) | Load 3 · 6/6 · 0 questions · 0.01 / 0.00 / 0.05 / 0.06 s · 0r. [receipt](../../evidence/f4/runs/offline-poshmark/opus.json) |
| mongodb | 8/18 · 8/18 | 25/25 · 7/7 | 453 / 41256 / 1343 | Load 1 · 11/12 · 7 questions · 0.22 / 1.17 / 0.99 / 2.38 s · 1r · section. [receipt](../../evidence/f4/runs/greenhouse-mongodb/local.json) | Load 2 · 11/12 · 7 questions · 0.31 / 0.00 / 1.43 / 1.74 s · 0r · whole. [receipt](../../evidence/f4/runs/greenhouse-mongodb/cache.json) | Load 3 · 11/12 · 7 questions · 0.16 / 6.28 / 0.92 / 7.37 s · 1r · section. [receipt](../../evidence/f4/runs/greenhouse-mongodb/opus.json) |
| catena-clearing | 8/9 · 8/9 | 9/9 · 0/0 | 106 / 215524 / 405 | Load 1 · 8/9 · 0 questions · 0.98 / 0.42 / 1.96 / 3.36 s · 1r · section. [receipt](../../evidence/f4/runs/lever-catena-clearing/local.json) | Load 2 · 8/9 · 0 questions · 0.85 / 0.00 / 1.94 / 2.80 s · 0r · whole. [receipt](../../evidence/f4/runs/lever-catena-clearing/cache.json) | Load 3 · 8/9 · 0 questions · 0.56 / 3.87 / 2.16 / 6.59 s · 1r · section. [receipt](../../evidence/f4/runs/lever-catena-clearing/opus.json) |
| modal | 4/4 · 4/4 | 4/4 · 0/0 | 183 / 16295 / 497 | Load 1 · 3/3 · 1 questions · 0.03 / 0.47 / 0.08 / 0.58 s · 1r · section. [receipt](../../evidence/f4/runs/ashby-modal/local.json) | Load 2 · 3/3 · 1 questions · 0.14 / 0.00 / 0.15 / 0.29 s · 0r · whole. [receipt](../../evidence/f4/runs/ashby-modal/cache.json) | Load 3 · 3/3 · 1 questions · 0.06 / 2.65 / 0.06 / 2.77 s · 1r. [receipt](../../evidence/f4/runs/ashby-modal/opus.json) |
| okta | 6/16 · 6/16 | 21/21 · 5/5 | 460 / 44897 / 4229 | Load 1 · 11/13 · 3 questions · 0.28 / 1.42 / 0.97 / 2.67 s · 1r · section. [receipt](../../evidence/f4/runs/greenhouse-okta/local.json) | Load 2 · 11/13 · 3 questions · 0.51 / 0.00 / 1.54 / 2.06 s · 0r · whole. [receipt](../../evidence/f4/runs/greenhouse-okta/cache.json) | Load 3 · 11/13 · 3 questions · 0.15 / 4.70 / 0.92 / 5.77 s · 1r · section. [receipt](../../evidence/f4/runs/greenhouse-okta/opus.json) |
| ro | 13/14 · 13/14 | 14/14 · 0/3 | 390 / 225706 / 1169 | Load 1 · 11/12 · 3 questions · 0.70 / 0.66 / 1.76 / 3.12 s · 1r · section. [receipt](../../evidence/f4/runs/lever-ro/local.json) | Load 2 · 11/12 · 3 questions · 0.20 / 0.00 / 1.75 / 1.95 s · 0r · whole. [receipt](../../evidence/f4/runs/lever-ro/cache.json) | Load 3 · 11/12 · 3 questions · 0.17 / 3.78 / 2.16 / 6.11 s · 1r · section. [receipt](../../evidence/f4/runs/lever-ro/opus.json) |
| cohere | 8/8 · 8/8 | 6/6 · 0/0 | 287 / 18984 / 902 | Load 2 · 7/8 · 0 questions · 0.09 / 0.34 / 1.03 / 1.46 s · 1r · section. [receipt](../../evidence/f4/runs/ashby-cohere/local.json) | Load 3 · 7/8 · 0 questions · 0.13 / 0.00 / 1.28 / 1.41 s · 0r · whole. [receipt](../../evidence/f4/runs/ashby-cohere/cache.json) | - |
| reddit | 9/19 · 9/19 | 18/18 · 5/5 | 287 / 38908 / 1952 | Load 1 · 14/14 · 0 questions · 0.13 / 0.38 / 0.79 / 1.30 s · 1r · section. [receipt](../../evidence/f4/runs/greenhouse-reddit/local.json) | Load 2 · 14/14 · 0 questions · 0.31 / 0.00 / 0.96 / 1.27 s · 0r · whole. [receipt](../../evidence/f4/runs/greenhouse-reddit/cache.json) | Load 3 · 14/14 · 0 questions · 0.12 / 4.16 / 0.88 / 5.16 s · 1r · section. [receipt](../../evidence/f4/runs/greenhouse-reddit/opus.json) |
| sep | 14/16 · 14/16 | 15/15 · 0/5 | 491 / 221185 / 1781 | Load 2 · 12/14 · 2 questions · 0.47 / 1.20 / 1.90 / 3.58 s · 1r · section. [receipt](../../evidence/f4/runs/lever-sep/local.json) | Load 3 · 12/14 · 2 questions · 0.78 / 0.00 / 1.77 / 2.55 s · 0r · whole. [receipt](../../evidence/f4/runs/lever-sep/cache.json) | - |
| elevenlabs | 4/6 · 4/6 | 7/7 · 0/0 | 516 / 22303 / 1051 | Load 1 · 5/7 · 0 questions · 0.07 / 0.60 / 2.65 / 3.33 s · 1r · section. [receipt](../../evidence/f4/runs/ashby-elevenlabs/local.json) | Load 2 · 5/7 · 0 questions · 0.14 / 0.00 / 1.11 / 1.25 s · 0r · whole. [receipt](../../evidence/f4/runs/ashby-elevenlabs/cache.json) | Load 3 · 5/7 · 0 questions · 0.13 / 5.73 / 0.99 / 6.85 s · 1r · section. [receipt](../../evidence/f4/runs/ashby-elevenlabs/opus.json) |
| robinhood | 8/29 · 8/29 | 35/35 · 12/12 | 584 / 49184 / 3806 | Load 1 · 12/14 · 9 questions · 0.25 / 1.30 / 1.49 / 3.04 s · 1r · section. [receipt](../../evidence/f4/runs/greenhouse-robinhood/local.json) | Load 2 · 12/14 · 9 questions · 0.21 / 0.00 / 1.34 / 1.55 s · 0r · whole. [receipt](../../evidence/f4/runs/greenhouse-robinhood/cache.json) | Load 3 · 12/14 · 9 questions · 0.15 / 5.20 / 0.88 / 6.24 s · 1r · section. [receipt](../../evidence/f4/runs/greenhouse-robinhood/opus.json) |
| infinit | 15/16 · 15/16 | 16/16 · 0/0 | 291 / 226138 / 1150 | Load 1 · 11/12 · 4 questions · 0.55 / 1.20 / 1.87 / 3.62 s · 1r · section. [receipt](../../evidence/f4/runs/lever-infinit/local.json) | Load 2 · 11/12 · 4 questions · 1.15 / 0.00 / 3.85 / 5.01 s · 0r · whole. [receipt](../../evidence/f4/runs/lever-infinit/cache.json) | Load 3 · 11/12 · 4 questions · 0.67 / 4.84 / 1.34 / 6.86 s · 1r · section. [receipt](../../evidence/f4/runs/lever-infinit/opus.json) |
| perplexity | - · - | 8/8 · 0/0 | 330 / 19826 / 1556 | Load 1 · 5/6 · 4 questions · 0.06 / 0.86 / 1.00 / 1.92 s · 1r · section. [receipt](../../evidence/f4/runs/ashby-perplexity/local.json) | Load 2 · 5/6 · 4 questions · 0.06 / 0.00 / 1.34 / 1.40 s · 0r · whole. [receipt](../../evidence/f4/runs/ashby-perplexity/cache.json) | Load 3 · 5/6 · 4 questions · 0.15 / 3.46 / 1.03 / 4.64 s · 1r · section. [receipt](../../evidence/f4/runs/ashby-perplexity/opus.json) |
| waymo | - · - | 43/43 · 16/16 | 593 / 46887 / 2499 | Load 1 · 9/10 · 17 questions · 0.28 / 1.18 / 1.09 / 2.55 s · 1r · section. [receipt](../../evidence/f4/runs/greenhouse-waymo/local.json) | Load 2 · 8/10 · 17 questions · 0.29 / 0.00 / 1.48 / 1.77 s · 0r · whole. [receipt](../../evidence/f4/runs/greenhouse-waymo/cache.json) | Load 3 · 9/10 · 17 questions · 0.28 / 3.32 / 0.88 / 4.48 s · 1r · section. [receipt](../../evidence/f4/runs/greenhouse-waymo/opus.json) |
| zapier | - · - | 12/12 · 0/0 | 986 / 45569 / 3133 | Load 1 · 9/12 · 2 questions · 0.27 / 1.66 / 1.24 / 3.17 s · 1r · section. [receipt](../../evidence/f4/runs/ashby-zapier/local.json) | Load 2 · 9/12 · 2 questions · 0.27 / 0.00 / 2.04 / 2.31 s · 0r · whole. [receipt](../../evidence/f4/runs/ashby-zapier/cache.json) | Load 3 · 9/11 · 3 questions · 0.20 / 8.01 / 0.25 / 8.47 s · 1r. [receipt](../../evidence/f4/runs/ashby-zapier/opus.json) |

## Five questions

### 1. Time to a filled, proven form

Times are median and p90 in seconds. Page-ready processing excludes benchmark diagnostics. Navigation time includes them. Receipts include starting and ending load average and I/O pressure for each stage. [F2 summary](../../evidence/f2/summary.json), [F4 summary](../../evidence/f4/summary.json)

| Sample | F2 / F4 visits | F2 navigation | F4 navigation | F2 ready | F4 ready | F2 observe, model, actions and proof | F4 observe, model, actions and proof |
| --- | ---: | ---: | ---: | ---: | ---: | --- | --- |
| Qwen attempts | 28 / 33 | 2.816 / 5.215 | 3.477 / 5.192 | 1.631 / 4.511 | 2.073 / 3.576 | 0.178 / 0.565 · 1.113 / 3.845 · 0.171 / 0.651 | 0.209 / 0.638 · 0.605 / 1.300 · 1.023 / 1.962 |
| Qwen misses | 27 / 32 | 2.876 / 5.215 | 3.495 / 5.192 | 1.704 / 4.511 | 2.227 / 3.576 | 0.162 / 0.565 · 1.164 / 3.845 · 0.171 / 0.651 | 0.204 / 0.638 · 0.611 / 1.300 · 1.029 / 1.962 |
| Qwen misses with full proof | 6 / 8 | 1.308 / 3.163 | 1.981 / 2.912 | 0.287 / 1.704 | 0.826 / 1.795 | 0.023 / 0.113 · 0.190 / 1.435 · 0.073 / 0.206 | 0.132 / 0.268 · 0.188 / 1.076 · 0.143 / 0.936 |
| Opus attempts | 25 / 21 | 6.530 / 10.177 | 6.346 / 8.449 | 5.194 / 9.470 | 5.155 / 7.369 | 0.154 / 0.591 · 4.434 / 8.470 · 0.189 / 0.700 | 0.153 / 0.562 · 3.782 / 6.227 · 0.881 / 1.732 |
| Opus visits with full proof | 4 / 8 | 6.982 / 8.363 | 3.640 / 9.171 | 5.229 / 6.551 | 1.700 / 8.031 | 0.087 / 0.321 · 4.990 / 6.247 · 0.167 / 0.215 | 0.141 / 0.659 · 1.323 / 5.931 · 0.272 / 1.732 |

Qwen made 26 calls at 0.840 / 1.420 s in F4, versus 24 at 1.513 / 3.845 s in F2. Starting 1-minute load average was 5.96 / 8.03 in F4 and 2.88 / 3.15 in F2. I/O pressure was 44.90 / 78.16% some avg10 and 2.39 / 23.23%, respectively. [F2 summary](../../evidence/f2/summary.json), [F4 summary](../../evidence/f4/summary.json)

Opus made 16 calls at 4.428 / 6.283 s in F4, versus 24 at 4.686 / 8.470 s in F2. Starting 1-minute load average was 10.40 / 12.22 in F4 and 2.46 / 3.39 in F2. I/O pressure was 64.95 / 81.81% some avg10 and 7.72 / 64.15%, respectively. [F2 summary](../../evidence/f2/summary.json), [F4 summary](../../evidence/f4/summary.json)

Qwen3 reached health in 32.917 s and finished constrained warmup in 0.163 s. F2 took 16.067 s and 0.146 s. The F4 Opus OK probe took 7.912 s, with 1.505 s outside the CLI and 1.397 s inside the CLI but outside the API. F2 measured 1.470 s and 2.015 s on those parts. [F4 readiness](../../evidence/f4/local-load.json), [F4 warmup](../../evidence/f4/local-warmup.json), [F4 Opus probe](../../evidence/f4/opus-preflight.json), [F2 readiness](../../evidence/f2/local-load.json), [F2 warmup](../../evidence/f2/local-warmup.json), [F2 Opus probe](../../evidence/f2/opus-preflight.json)

### 2. View size and control coverage

All counts use the o200k_base tokenizer. Coverage includes inventoried controls that the binder later filters, such as internal picker inputs. [F2 summary](../../evidence/f2/summary.json), [F4 summary](../../evidence/f4/summary.json)

| Metric | F2 | F4 |
| --- | ---: | ---: |
| View tokens, median / p90 | 383 / 954 | 390 / 986 |
| HTML tokens, median / p90 | 42,296 / 226,125 | 43,520 / 225,706 |
| AX tokens, median / p90 | 1,484 / 4,850 | 1,550 / 4,229 |
| HTML-to-view ratio, median / p90 | 91.08 / 777.06 | 91.07 / 777.11 |
| AX-to-view ratio, median / p90 | 3.11 / 10.64 | 3.18 / 9.19 |
| Controls caught | 473/473 | 537/537 |
| Controls without role / name | 72 / 95 | 84 / 103 |

### 3. Cache-hit time to proven

The whole-form cache hit on 32/32 F4 replay visits that reached binding, compared with 29/29 in F2. Both called zero models on replay. The median across all F4 hits exceeded 1 s. Complete F4 replays met the under-1 s median. [F2 summary](../../evidence/f2/summary.json), [F4 summary](../../evidence/f4/summary.json)

| Sample | F2 visits | F2 navigation | F2 ready | F4 visits | F4 navigation | F4 ready |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All hits | 29 | 1.641 / 2.367 | 0.617 / 1.062 | 32 | 2.870 / 4.729 | 1.353 / 2.800 |
| Complete hits | 7 | 1.102 / 2.159 | 0.144 / 0.375 | 9 | 1.772 / 2.378 | 0.506 / 1.266 |

| Family | F2 later companies with a section hit | F4 later companies with a section hit |
| --- | ---: | ---: |
| Greenhouse | 7/8 | 8/9 |
| Lever | 6/7 | 7/8 |
| Ashby | 4/7 | 7/9 |

### 4. Field proof by kind

The table counts fields the receipt judged fillable. Independent inventory proof counted 175/241 in F2 and 230/272 in F4 for Qwen, 174/242 and 222/263 for cache, and 165/227 and 142/166 for Opus. The labelled comparison checks whether bindings name the right data key. [F2 summary](../../evidence/f2/summary.json), [F4 summary](../../evidence/f4/summary.json)

| Kind | F2 Qwen | F4 Qwen | F2 cache | F4 cache | F2 Opus | F4 Opus |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Text | 173/224 | 188/191 | 173/224 | 181/184 | 151/195 | 110/112 |
| Custom dropdown | 5/47 | 40/61 | 5/47 | 40/60 | 1/40 | 29/38 |
| Native dropdown | 5/10 | 3/5 | 5/11 | 2/4 | 2/4 | 0/0 |
| File upload | 18/35 | 30/31 | 17/35 | 28/30 | 17/35 | 17/18 |
| Date picker | 2/2 | 2/2 | 2/2 | 2/2 | 1/1 | 2/2 |
| Toggle | 39/42 | 5/8 | 39/42 | 5/8 | 9/10 | 1/4 |
| Radio group | 9/12 | 6/15 | 9/12 | 6/14 | 1/4 | 0/3 |
| Rich text | 0/0 | 0/5 | 0/0 | 0/5 | 0/0 | 0/0 |
| Other | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 | 0/0 |
| Total | 251/372 | 274/318 | 250/373 | 264/307 | 182/289 | 159/177 |

F2 reported 107, 107 and 179 required questions across the cold, cache and Opus passes. F4 reported 99, 98 and 64. The F4 Lever pass reads the label attached to a checklist and groups its choices into one question. The F2 Palantir pass counted language options individually and sometimes assigned an unrelated yes/no answer to a checkbox. [F2 Palantir](../../evidence/f2/runs/lever-palantir/local.json), [F4 Palantir](../../evidence/f4/runs/lever-palantir/local.json)

### 5. Timing, proof and reuse targets

Observe and infer finished under 2 s on 89/89 timed visits, versus 85/85 in F2. F4 took 0.179 / 0.659 s versus 0.154 / 0.565 s. Qwen reached full proof within 10 s after ready on 5 live forms, compared with 3 in F2. Opus did so on 4 live forms, compared with 3. Most live forms still had a supplied field without proof. Each ATS exceeded the 50% section reuse target. [F2 summary](../../evidence/f2/summary.json), [F4 summary](../../evidence/f4/summary.json)

## Where dropdown options come from

| Family | F2 finding | F4 finding and recipe |
| --- | --- | --- |
| Greenhouse | Waymo proved a phone country with CDP ArrowDown. Other pickers could stop at Loading or No options. | After the embedded app hydrates, ArrowDown opens phone-country and screening lists with local options. The city menu starts empty. Typing San Fran sends a public GET. The full profile location disambiguates same-named cities. [F2 Waymo](../../evidence/f2/verification/waymo-cdp-keyboard.json), [F4 Figma](../../evidence/f4/runs/greenhouse-figma/local.json), [Greenhouse API](https://docs.greenhouse.io/job-board.html) |
| Lever | Native select options were already in the page. F2 recorded no custom Lever recipe. | Native choices still arrive in the page. The location box sends GET /searchLocations 500 ms after typing. The final actor waits for the new results, presses mouse down on the matched row and checks the page's selected location. [F2 Palantir](../../evidence/f2/runs/lever-palantir/local.json), [Lever client code](https://jobs.lever.co/js/retrieveLocations.js), [F4 CMGX](../../evidence/f4/verification/runs/lever-cmgx/probe.json) |
| Ashby | F2 recorded no distinct custom recipe. | Native radio choices arrive with the form. The location box uses the ApiAutocompleteGeoLocation POST after typing. The fence blocks it and the popup shows No results. The recipe records this outcome. [F2 recipes](../../evidence/f2/recipes-local.json), [F4 OpenAI](../../evidence/f4/runs/ashby-openai/local.json) |

The picker waits for the options DOM to change within 800 ms per try, or 1,350 ms on Lever to account for its debounce. Greenhouse search-to-choice visits took 0.460 / 0.562 s. The repaired CMGX picker took 1.329 s. The frozen fence allows only the observed option GET endpoints and refuses redirects from them. [Picker statistics](../../evidence/f4/summary.json), [replay recipes](../../evidence/f4/recipes-cache.json), [follow-up recipes](../../evidence/f4/verification/recipes-probe.json), [fence](../../src/guard.mjs)

## Upload proof states

| State | F2 Qwen | F4 Qwen | F2 cache | F4 cache | F2 Opus | F4 Opus |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| selected-not-sent | n/a | 30 | n/a | 28 | n/a | 17 |
| unproven | 17 | 1 | 18 | 2 | 18 | 1 |
| uploaded | 0 | 0 | 0 | 0 | 0 | 0 |

F2 read the file input's name at final proof. Thirteen Qwen file controls had disappeared by then. F4 captures the input's file name and size on selection and waits for a new visible filename or pending indicator in the upload widget. It keeps that reading if the site replaces the input. A different name or size in a surviving input fails proof. The Facebook fixture kept the local selection and displayed no upload indicator, so its photo remained unproven. [F2 file failures](../../evidence/f2/summary.json), [lifecycle source](../../src/file-proof.mjs), [file regression](../../test/compiler.test.mjs), [Facebook](../../evidence/f4/runs/offline-facebook/local.json)

## Labelled screening questions

Commit fcaada6 froze 150 questions in 24 batches before any F4 model call. Each label records its F2 receipt and control ID. Forty-nine questions have a supplied key. The remaining 101 use needs-answer. The score treats a valid optional skip as an unanswered question. F2 measured agreement with Opus on 158 bindings. [Labels](../../evidence/f4/binding-labels.json), [F2 paired requests](../../evidence/f2/model-comparison.json), [evaluation runner](../../src/evaluate-bindings.mjs)

| Model | F2 agreement with Opus | F4 correct | F4 keys correct | F4 needs-answer correct | F4 model call median / p90 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Qwen3 4B | 62/158 | 119/150 | 33/49 | 86/101 | 0.677 / 1.405 s. [Receipt](../../evidence/f4/binding-qwen3.json) |
| Qwen3.5 4B | 103/158 | 116/150 | 22/49 | 94/101 | 0.775 / 1.349 s. [Receipt](../../evidence/f4/binding-qwen35.json) |
| Opus 5.5 | Reference | 142/150 | 46/49 | 96/101 | 3.879 / 5.743 s. [Receipt](../../evidence/f4/binding-opus.json) |

F4 chose Qwen3 for its higher overall score, more correct supplied keys and lower median latency. Its server added 3,158 MiB of GPU use. Qwen3.5 added 2,956 MiB. Both fit on the RTX 2070 Super and both shut down after the comparison. The rule binder still runs first. The added rules cover labelled cases such as "Link to your Github profile" and "How did you learn about this job?" The binder leaves work-location preferences and conditional work authorization unanswered. [Qwen3 receipt](../../evidence/f4/binding-qwen3.json), [Qwen3.5 receipt](../../evidence/f4/binding-qwen35.json), [rule checks](../../test/bind.test.mjs), [corpus server shutdown](../../evidence/f4/local-stop.json)

In the labelled run, Qwen3 reached health in 27.055 s and warmed up in 0.495 s. Qwen3.5 took 10.859 s and 0.373 s. The F2 comparison recorded 16.067 s and 0.146 s for Qwen3 and 55.859 s and 13.957 s for Qwen3.5. [F4 Qwen3](../../evidence/f4/binding-qwen3.json), [F4 Qwen3.5](../../evidence/f4/binding-qwen35.json), [F2 Qwen3](../../evidence/f2/local-load.json), [F2 warmup](../../evidence/f2/local-warmup.json), [F2 Qwen3.5](../../evidence/f2/model-comparison.json)

## What breaks the fast path

- Ashby location remained unproven when the fence blocked its options POST. Its resume selection still passed on the same form. [OpenAI receipt](../../evidence/f4/runs/ashby-openai/local.json)
- The measured Lever actor received location options and missed the site's label format. The follow-up proved 12/12 on CMGX, up from 11/12 on that posting's cold and cache visits. The recovered Zoox replay reached 10/11, up from 9/11 cold. [CMGX cold](../../evidence/f4/runs/lever-cmgx/local.json), [CMGX follow-up](../../evidence/f4/verification/runs/lever-cmgx/probe.json), [Zoox cold](../../evidence/f4/runs/lever-zoox/local.json), [Zoox follow-up](../../evidence/f4/verification/runs/lever-zoox/cache.json)
- Ramp's cold pass treated two messaging consent questions and their display copies as phone fields. The follow-up proved the standalone phone field and reported both messaging questions. It proved 5/5 rule-bound fields, up from 5/12 supplied-field proofs on the cold visit. [Ramp cold](../../evidence/f4/runs/ashby-ramp/local.json), [Ramp follow-up](../../evidence/f4/verification/runs/ashby-ramp/probe.json)

## What to build next

1. Measure the final Lever change on the next fresh corpus. Both follow-up location checks passed. The corpus measurements used the earlier actor. [CMGX follow-up](../../evidence/f4/verification/runs/lever-cmgx/probe.json), [Zoox follow-up](../../evidence/f4/verification/runs/lever-zoox/cache.json)
2. Inspect the remaining source, consent and location failures against the available options. Check the independent inventory's internal picker inputs and extra Ashby autofill input before using it alone as the gating metric. [Failure rows](../../evidence/f4/summary.json), [Notion inventory](../../evidence/f4/runs/ashby-notion/local.json)

## Model view example

Facebook's view used 87 tokens, compared with 1,638 HTML tokens and 123 AX tokens. F2 used 87, 1,638 and 123. The category choice revealed SKU and the runner proved the new field. [F2 receipt](../../evidence/f2/runs/offline-facebook/local.json), [F4 receipt](../../evidence/f4/runs/offline-facebook/local.json)

~~~text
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
~~~

## Commits and verification

- fcaada6 froze the labels.
- e29be8b contains the engine and runner used for the corpus.
- fe6cacf fixes Lever location matching and separates Ashby's messaging controls.
- The final suite passed 16 tests in 56.73 s. [Test log](../../evidence/f4/tests.log), [host timing](../../evidence/f4/test-timing.json), [follow-up receipts](../../evidence/f4/verification)
