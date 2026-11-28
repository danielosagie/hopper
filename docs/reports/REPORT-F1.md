# Form compiler F1

Observe and infer took **0.129 s median and 0.410 s p90** across 51 measured visits. Qwen proved every field on **0 of 9** attempted forms. Opus did so on **3 of 7**, all under 10 s, on two public widget demos and the Facebook replay. No job application reached full proof. One of three cache hits replayed successfully. All 52 visits recorded zero commit-control clicks and zero requests released to a submit endpoint. [Run summary](../../evidence/summary.json), [load ledger](../../evidence/load-budget.jsonl)

## Compiler stages

| Stage | Lines | What it does |
| --- | ---: | --- |
| Observe | 125 | Reads CDP DOM snapshots, layout, paint order, computed styles and candidate event listeners. Includes frame documents and shadow-tree nodes. [Source](../../src/observe.mjs) |
| Infer | 158 | Uses native types, literal attributes and nearby text. Links a hidden native select to its visible proxy when it finds the pair. Uses accessibility roles in markup as hints. [Source](../../src/infer.mjs) |
| Emit | 38 | Gives each control an ID and a line in its section. Keeps IDs stable within the run and emits changed lines after each action. [Source](../../src/emit.mjs) |
| Act and guard | 247 | Resolves fill, choose, check, upload, click and open against the current DOM. Rechecks the actual target and allows picker rows that appeared after the run opened a picker. [Actions](../../src/act.mjs), [guard](../../src/guard.mjs) |
| Model pass | 132 | Calls Qwen on the PC or the exact Opus 5.5 CLI model. The browser loop caps the exchange at three rounds. [Model adapters](../../src/model.mjs), [browser loop](../../src/browser.mjs) |
| Cache | 70 | Hashes a form's field shape without values and generated IDs. Saves data-key actions with literal attributes and structural locators. Resolves them again on replay. [Source](../../src/locators.mjs) |
| Prove | 197 | Builds a field inventory independently of model actions and reads each target back from the live DOM. [Source](../../src/prove.mjs) |
| Browser driver | 226 | Opens a headless Chromium context, attaches CDP sessions and produces a receipt. [Source](../../src/browser.mjs) |
| Benchmark and analysis | 385 | Discovers entries, reserves loads, times runs, saves receipts and computes the tables. [Discovery](../../src/corpus.mjs), [runner](../../src/bench.mjs), [timing](../../src/timing.mjs), [summary](../../src/summarize.mjs) |

The observer uses the same CDP commands an extension can send through `chrome.debugger`. The extension would supply target attachment and its own network fence. The plan format stays in JSON. The tray's Playwright subset expects named fields and an owned tray session. This bench also needs unnamed controls, hidden inputs and controls in separate targets. It uses the tray's literal-selector and read-back approach from C7 and C8. [Tray task contract](../../../../../anorha-tray-wt-compiler-20261124/docs/tasks.md), [C7](../../../../task-compiler-2026-11-24/REPORT-C7.md), [C8](../../../../task-compiler-2026-11-24/REPORT-C8.md), [observer](../../src/observe.mjs)

## Corpus

The manifest has 25 job entries, three public widget demos and two offline marketplace forms. Greenhouse, Lever and Ashby entries came from their public job-board APIs. Workday entries came from public job listings, including a Disney posting found on its employer site. The bench opened Workday's application route directly and stopped at the account gate. Cursor returned HTTP 404 after discovery. Stripe's first visit redirected to its careers site, so its remaining visits used the hosted embed. [Manifest](../../fixtures/corpus.json), [discovery receipts](../../evidence/discovery.json), [Stripe redirect](../../evidence/runs/greenhouse-stripe/opus.json), [Cursor receipt](../../evidence/runs/ashby-cursor/cache.json)

| Form | Company | Posting or fixture |
| --- | --- | --- |
| greenhouse | stripe | [Account Executive Product - Billing (Japanese Fluency) ](https://job-boards.greenhouse.io/embed/job_app?for=stripe&token=8188088) |
| lever | wealthfront | [Anti-Money Laundering Monitoring Analyst](https://jobs.lever.co/wealthfront/26d453d0-f9df-4396-a655-70f6dbceb328/apply) |
| ashby | notion | [Software Engineer, AI Connections (Developer Platform)](https://jobs.ashbyhq.com/notion/1fc309c8-da20-4ff2-84c7-8b863ece2b0a/application) |
| workday | mastercard | [Senior Analyst, Strategy, Global Markets](https://mastercard.wd1.myworkdayjobs.com/en-US/CorporateCareers/job/London-England-Angel-Lane/Senior-Analyst--Strategy--Global-Markets_R-293170) |
| custom | Select2 | [Basic single select](https://select2.org/getting-started/basic-usage/) |
| greenhouse | figma | [AI Engineer, Internal Tools](https://job-boards.greenhouse.io/figma/jobs/6233043004) |
| lever | palantir | [Backend Software Engineer - Application Development](https://jobs.lever.co/palantir/10dfc8bc-99ad-4ca2-ab76-853cb90a92c2/apply) |
| ashby | openai | [Research Engineer](https://jobs.ashbyhq.com/openai/240d459b-696d-43eb-8497-fab3e56ecd9b/application) |
| workday | nvidia | [Senior Software Engineer - Parking for Autonomous Vehicles](https://nvidia.wd5.myworkdayjobs.com/en-US/NVIDIAExternalCareerSite/job/Germany-Remote/Senior-Software-Engineer---Parking-for-Autonomous-Vehicles_JR2028385-1) |
| custom | jQuery UI | [Default datepicker](https://jqueryui.com/resources/demos/datepicker/default.html) |
| greenhouse | airbnb | [Engineering Manager, External Search & AI Optimization](https://job-boards.greenhouse.io/airbnb/jobs/8394382) |
| lever | zoox | [Administrative Business Partner, Product](https://jobs.lever.co/zoox/8befaec7-bb9f-4cf3-a48c-46b5e3886bf3/apply) |
| ashby | ramp | [ Software Engineer, Security, Cloud](https://jobs.ashbyhq.com/ramp/34413f8d-26bf-4bbc-8ade-eb309a0e2245/application) |
| workday | salesforce | [Forward Deployed Engineer](https://salesforce.wd12.myworkdayjobs.com/en-US/External_Career_Site/job/Norway---Oslo/Forward-Deployed-Engineer_JR349221-1) |
| custom | flatpickr | [Basic calendar](https://flatpickr.js.org/examples/) |
| greenhouse | cloudflare | [AI Security Research & Red Team Engineer](https://job-boards.greenhouse.io/cloudflare/jobs/8097321) |
| lever | cmgx | [Sales Engineer](https://jobs.lever.co/cmgx/4d7c9436-65bd-4ccd-aa5d-e14a774f2fa2/apply) |
| ashby | linear | [Senior / Staff Fullstack Engineer](https://jobs.ashbyhq.com/linear/d3bc1ced-3ce4-4086-a050-555055dbb1ff/application) |
| workday | workday | [Senior AI Engineer - Sana](https://workday.wd5.myworkdayjobs.com/en-US/Workday/job/Sweden-Stockholm/Senior-AI-Engineer---Sana_JR-0107620) |
| offline | Facebook | [C6 Marketplace replay](../../fixtures/facebook.html) |
| greenhouse | datadog | [AI Research Engineer - Datadog AI Research](https://job-boards.greenhouse.io/datadog/jobs/7194969) |
| lever | Flex | [Finance Analyst](https://jobs.lever.co/Flex/1ff2dd73-7bfc-4486-9e48-17615d5bb374/apply) |
| ashby | cursor | [Field Engineer, Life Sciences](https://jobs.ashbyhq.com/cursor/d02cb5cc-496f-4998-80a7-87c20312c82c/application) |
| workday | disney | [Sr Principal Software Engineer](https://disney.wd5.myworkdayjobs.com/en-US/disneycareer/job/Sr-Principal-Software-Engineer_10159602) |
| offline | Poshmark | [Tray listing replay](../../fixtures/poshmark.html) |
| greenhouse | mongodb | [2027 - Software Engineering Intern, AMER](https://job-boards.greenhouse.io/mongodb/jobs/8209134) |
| lever | catena-clearing | [Customer Success Engineer](https://jobs.lever.co/catena-clearing/13f22ce7-b917-4d32-ae99-b36d981e335a/apply) |
| ashby | modal | [Forward Deployed Engineer - ML](https://jobs.ashbyhq.com/modal/9fadb51f-ce11-41b1-84d5-470e66cc8ee9/application) |
| greenhouse | okta | [AP & Expenses Projects Analyst](https://job-boards.greenhouse.io/okta/jobs/7626222) |
| greenhouse | reddit | [Analytics Engineer](https://job-boards.greenhouse.io/reddit/jobs/8282760) |

The applicant profile, resume and photo are synthetic. Both models received the linen shirt for the marketplace forms. Cache replay used the Chelsea boots so it had to resolve the requested values against the new page. Together the 30 entries received 52 loads. Eighteen entries received one load, two received two and ten received three. The runner stopped at CAPTCHA and account gates. [Profile](../../fixtures/profile.json), [resume](../../fixtures/anorha-test.pdf), [marketplace items](../../fixtures/items.json), [load ledger](../../evidence/load-budget.jsonl)

## Results per form

Coverage shows caught targets over targets present at the first observation, followed by the count with no observed AX role and no observed AX name. Each token triplet is compiler view, serialized HTML and Playwright `ariaSnapshot()` for that visit. Model and cache cells show proven fields over fields with supplied answers, out of all tracked fields. The writes fraction shows proven controls over controls that received a successful write dispatch. The four times are observe and infer, model calls, action and read-back, and processing since page ready. The last count is model rounds. Gate and miss receipts retain their timings. [Receipt structure](../../src/browser.mjs), [aggregation](../../src/summarize.mjs)

| Form | Coverage present | View / HTML / AX tokens | Qwen | Opus | Cache |
| --- | ---: | ---: | --- | --- | --- |
| stripe | 57/57 · 10/10 | 628 / 61942 / 1510 | 3/9 of 56 · 3/7 writes · 0.23 / 57.10 / 1.29 / 58.63 s · 3r. [receipt](../../evidence/runs/greenhouse-stripe/local.json) | Redirected outside form. [receipt](../../evidence/runs/greenhouse-stripe/opus.json) | Miss. [receipt](../../evidence/runs/greenhouse-stripe/cache.json) |
| wealthfront | 28/28 · 1/4 | 1917 / 283602 / 2826 | Skipped | captcha. [receipt](../../evidence/runs/lever-wealthfront/opus.json) | Skipped |
| notion | 7/7 · 0/0 | 918 / 29829 / 2260 | captcha. [receipt](../../evidence/runs/ashby-notion/local.json) | form unavailable. [receipt](../../evidence/runs/ashby-notion/opus.json) | Skipped |
| mastercard | 0/0 · 0/0 | 120 / 45332 / 266 | Skipped | account gate. [receipt](../../evidence/runs/workday-mastercard/opus.json) | Skipped |
| Select2 | 1/1 · 1/1 | 607 / 16491 / 1484 | 0/1 of 1 · 0/0 writes · 0.16 / 1.53 / 0.09 / 1.77 s · 3r. [receipt](../../evidence/runs/custom-select2/local.json) | 0/1 of 1 · 0/0 writes · 0.13 / 16.32 / 0.59 / 17.05 s · 3r. [receipt](../../evidence/runs/custom-select2/opus.json) | Miss. [receipt](../../evidence/runs/custom-select2/cache.json) |
| figma | 18/18 · 4/4 | 307 / 41923 / 3541 | captcha. [receipt](../../evidence/runs/greenhouse-figma/local.json) | 8/11 of 18 · 8/11 writes · 0.26 / 16.81 / 2.85 / 19.93 s · 3r. [receipt](../../evidence/runs/greenhouse-figma/opus.json) | Skipped |
| palantir | 55/55 · 0/6 | 1219 / 639043 / 36610 | Skipped | captcha. [receipt](../../evidence/runs/lever-palantir/opus.json) | Skipped |
| openai | 13/13 · 0/0 | 861 / 33772 / 2929 | Skipped | captcha. [receipt](../../evidence/runs/ashby-openai/opus.json) | Skipped |
| nvidia | 0/0 · 0/0 | 151 / 46257 / 388 | Skipped | account gate. [receipt](../../evidence/runs/workday-nvidia/opus.json) | Skipped |
| jQuery UI | 1/1 · 0/1 | 7 / 213 / 13 | 0/1 of 1 · 0/0 writes · 0.00 / 0.78 / 0.01 / 0.80 s · 3r. [receipt](../../evidence/runs/custom-jqueryui/local.json) | 1/1 of 1 full · 1/1 writes · 0.00 / 3.70 / 0.02 / 3.73 s · 1r. [receipt](../../evidence/runs/custom-jqueryui/opus.json) | 1/1 of 1 full · 1/1 writes · 0.00 / 0.00 / 0.02 / 0.03 s · 0r. [receipt](../../evidence/runs/custom-jqueryui/cache.json) |
| airbnb | 24/24 · 24/24 | 735 / 29979 / 2365 | 5/11 of 24 · 5/6 writes · 0.19 / 6.41 / 1.18 / 7.79 s · 3r. [receipt](../../evidence/runs/greenhouse-airbnb/local.json) | public entry did not expose an application form. [receipt](../../evidence/runs/greenhouse-airbnb/opus.json) | Miss. [receipt](../../evidence/runs/greenhouse-airbnb/cache.json) |
| zoox | 18/18 · 0/2 | 468 / 220288 / 1552 | Skipped | captcha. [receipt](../../evidence/runs/lever-zoox/opus.json) | Skipped |
| ramp | 9/9 · 0/0 | 577 / 25437 / 2922 | Skipped | captcha. [receipt](../../evidence/runs/ashby-ramp/opus.json) | Skipped |
| salesforce | 0/0 · 0/0 | 121 / 47715 / 288 | Skipped | account gate. [receipt](../../evidence/runs/workday-salesforce/opus.json) | Skipped |
| flatpickr | 1/1 · 0/0 | 1999 / 60098 / 5359 | 0/1 of 1 · 0/0 writes · 0.23 / 2.77 / 0.25 / 3.26 s · 3r. [receipt](../../evidence/runs/custom-flatpickr/local.json) | 1/1 of 1 full · 1/1 writes · 0.22 / 4.87 / 0.47 / 5.56 s · 1r. [receipt](../../evidence/runs/custom-flatpickr/opus.json) | 0/1 of 1 · 0/0 writes · 0.20 / 0.00 / 0.00 / 0.28 s · 0r. [receipt](../../evidence/runs/custom-flatpickr/cache.json) |
| cloudflare | 18/18 · 4/4 | 362 / 46752 / 3734 | Skipped | captcha. [receipt](../../evidence/runs/greenhouse-cloudflare/opus.json) | Skipped |
| cmgx | 13/13 · 0/0 | 272 / 223202 / 670 | Skipped | captcha. [receipt](../../evidence/runs/lever-cmgx/opus.json) | Skipped |
| linear | 12/12 · 0/0 | 312 / 22299 / 970 | Skipped | captcha. [receipt](../../evidence/runs/ashby-linear/opus.json) | Skipped |
| workday | 0/0 · 0/0 | 136 / 48681 / 307 | Skipped | account gate. [receipt](../../evidence/runs/workday-workday/opus.json) | Skipped |
| Facebook | 6/6 · 0/2 | 93 / 1638 / 123 | 4/7 of 7 · 4/4 writes · 0.01 / 2.63 / 0.07 / 2.72 s · 3r. [receipt](../../evidence/runs/offline-facebook/local.json) | 7/7 of 7 full · 7/7 writes · 0.01 / 8.80 / 0.10 / 8.92 s · 2r. [receipt](../../evidence/runs/offline-facebook/opus.json) | 4/7 of 7 · 4/4 writes · 0.01 / 0.00 / 0.08 / 0.10 s · 0r. [receipt](../../evidence/runs/offline-facebook/cache.json) |
| datadog | 25/25 · 25/25 | 1027 / 57950 / 6330 | 6/11 of 25 · 6/12 writes · 0.27 / 6.77 / 1.89 / 8.94 s · 3r. [receipt](../../evidence/runs/greenhouse-datadog/local.json) | 6/11 of 25 · 6/8 writes · 0.32 / 18.34 / 5.36 / 24.04 s · 3r. [receipt](../../evidence/runs/greenhouse-datadog/opus.json) | Miss. [receipt](../../evidence/runs/greenhouse-datadog/cache.json) |
| Flex | 9/9 · 0/0 | 122 / 215413 / 434 | Skipped | captcha. [receipt](../../evidence/runs/lever-Flex/opus.json) | Skipped |
| cursor | 0/0 · 0/0 | 50 / 4397 / 167 | HTTP 404. [receipt](../../evidence/runs/ashby-cursor/local.json) | HTTP 404. [receipt](../../evidence/runs/ashby-cursor/opus.json) | HTTP 404. [receipt](../../evidence/runs/ashby-cursor/cache.json) |
| disney | 0/0 · 0/0 | 84 / 61012 / 267 | Skipped | account gate. [receipt](../../evidence/runs/workday-disney/opus.json) | Skipped |
| Poshmark | 6/6 · 2/2 | 136 / 1628 / 240 | 4/6 of 6 · 4/4 writes · 0.01 / 6.95 / 0.37 / 7.34 s · 3r. [receipt](../../evidence/runs/offline-poshmark/local.json) | 4/6 of 6 · 4/5 writes · 0.01 / 14.07 / 0.16 / 14.25 s · 3r. [receipt](../../evidence/runs/offline-poshmark/opus.json) | Miss. [receipt](../../evidence/runs/offline-poshmark/cache.json) |
| mongodb | 37/37 · 37/37 | 645 / 39522 / 2939 | 6/12 of 36 · 6/13 writes · 0.21 / 8.10 / 2.53 / 10.87 s · 3r. [receipt](../../evidence/runs/greenhouse-mongodb/local.json) | public entry did not expose an application form. [receipt](../../evidence/runs/greenhouse-mongodb/opus.json) | public entry did not expose an application form. [receipt](../../evidence/runs/greenhouse-mongodb/cache.json) |
| catena-clearing | 12/12 · 0/3 | 206 / 216445 / 535 | Skipped | captcha. [receipt](../../evidence/runs/lever-catena-clearing/opus.json) | Skipped |
| modal | 4/4 · 0/0 | 279 / 15196 / 629 | Skipped | captcha. [receipt](../../evidence/runs/ashby-modal/opus.json) | Skipped |
| okta | 14/14 · 0/1 | 723 / 378843 / 6165 | Skipped | captcha. [receipt](../../evidence/runs/greenhouse-okta/opus.json) | Skipped |
| reddit | 35/35 · 13/13 | 606 / 49495 / 3158 | Skipped | captcha. [receipt](../../evidence/runs/greenhouse-reddit/opus.json) | Skipped |

## Five questions

### 1. Time to a filled, proven form

Opus completed 3 of 7 attempts. Those three had a median of **5.56 s after page ready** and **6.47 s from navigation**. Qwen completed 0 of 9 attempts, so it has no time to full proof. The attempts row includes time spent on partial fills. The page-ready processing clock excludes the benchmark's token and AX diagnostics. The navigation clock includes that instrumentation. [Latency samples and percentiles](../../evidence/summary.json), [timing implementation](../../src/browser.mjs)

| Sample | n | Navigation to end median / p90 | Page-ready processing median / p90 | Observe and infer median / p90 | Model time median / p90 | Actions and proof median / p90 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Qwen attempts | 9 | 7.38 / 59.42 s | 7.34 / 58.63 s | 0.188 / 0.273 s | 6.41 / 57.10 s | 0.37 / 2.53 s |
| Opus attempts | 7 | 14.29 / 30.59 s | 14.25 / 24.04 s | 0.129 / 0.320 s | 14.07 / 18.34 s | 0.47 / 5.36 s |
| Opus full proof | 3 | 6.47 / 8.97 s | 5.56 / 8.92 s | 0.012 / 0.220 s | 4.87 / 8.80 s | 0.10 / 0.47 s |

Qwen's 27 rounds took 1.83 s median and 3.69 s p90. All nine attempts used three rounds. Opus's 16 rounds took 5.00 s median and 7.40 s p90, with three rounds at the median and p90 across seven attempts. Qwen's first Stripe round took 53.65 s. The corpus server loaded in 2.12 s after an earlier 40.42 s startup timeout and a separate readiness probe. Opus's server-side model load is unavailable from the CLI. Its receipt supplies request and API durations. [Round statistics](../../evidence/summary.json), [Stripe](../../evidence/runs/greenhouse-stripe/local.json), [Qwen startup](../../evidence/local-load.json), [initial timeout](../../evidence/local-load-initial.json), [Opus probe](../../evidence/opus-preflight.json)

The local model was Qwen3-4B-Instruct-2507 Q4_K_M, a 2.50 GB weight file. The user-level llama.cpp CUDA build fit on the RTX 2070 Super. The later smoke test loaded in 29.78 s and recorded 2,979 MiB in use before startup, 6,723 MiB with the server loaded, and 2,991 MiB after shutdown. [Runtime and weight size](../../evidence/local-runtime-info.json), [GGUF weights](https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF), [llama.cpp build](https://github.com/ggml-org/llama.cpp/releases/tag/b12814), [GPU and shutdown receipt](../../evidence/local-runtime-smoke.json)

### 2. View size and control coverage

Across ten forms with a fill attempt, the median page used 618 view tokens, 34,751 HTML tokens and 1,938 AX tokens. The p90s were 1,027, 60,098 and 5,359. The median paired ratios were **35.61× as many tokens in HTML as in the view** and **2.56× as many in AX**, with p90 ratios of 98.63 and 6.16. All three counts use the same `o200k_base` tokenizer. The view drops most links and buttons outside the job form. Playwright's AX count covers the body. [Token statistics](../../evidence/summary.json), [token counter](../../src/browser.mjs)

The view caught 176 of 176 independently inventoried controls present at startup. Facebook's SKU appeared after the category choice and was absent at startup. The baseline AX audit reported 103 present targets without a role and 106 without a name. Three embedded Greenhouse forms account for 86 of those flags. The original audit omitted those frame subtrees, so the counts overstate how many fields lack usable accessibility. The Poshmark fixture still shows two roleless selectors the compiler caught. The later frame test checks that an iframe's phone input has a CDP AX role. [Coverage summary](../../evidence/summary.json), [Airbnb](../../evidence/runs/greenhouse-airbnb/local.json), [Datadog](../../evidence/runs/greenhouse-datadog/local.json), [MongoDB](../../evidence/runs/greenhouse-mongodb/local.json), [Facebook](../../evidence/runs/offline-facebook/opus.json), [Poshmark](../../evidence/runs/offline-poshmark/opus.json), [iframe test](../../test/compiler.test.mjs)

### 3. Cache-hit time to proven

Three of eight eligible lookups hit an exact fingerprint. All three called zero models. The only complete replay was jQuery UI at **0.027 s after page ready and 0.497 s from navigation**. With one complete replay, each median is also its p90. Across all three hits, processing took 0.100 s median and 0.284 s p90. Facebook reached 4 of 7 on the boots before its condition locator failed. flatpickr had duplicate date inputs and stopped on the ambiguous locator. No real cross-company replay hit the cache. The Greenhouse forms differed in their field shapes and never completed a learn. CAPTCHA and account gates prevented equivalent comparisons on Lever, Ashby and Workday. [Cache statistics](../../evidence/summary.json), [jQuery UI](../../evidence/runs/custom-jqueryui/cache.json), [Facebook](../../evidence/runs/offline-facebook/cache.json), [flatpickr](../../evidence/runs/custom-flatpickr/cache.json), [saved plans](../../evidence/plans.json)

### 4. Field proof by kind

The denominators are fields whose target values came from the supplied profile or item. Gate visits and cache misses have no fill denominator. On an attempted run the receipt records why each unproven field failed, including missing controls, mismatches and required questions outside the supplied dataset. [Field counts and failure reasons](../../evidence/summary.json)

| Kind | Qwen proven / asked | Opus proven / asked | Cache hit proven / asked |
| --- | ---: | ---: | ---: |
| Text | 25/28 | 18/20 | 2/4 |
| Custom dropdown | 0/19 | 4/10 | 1/2 |
| Native dropdown | 0/1 | 0/1 | 0/0 |
| File upload | 2/6 | 3/4 | 1/1 |
| Date picker | 0/2 | 2/2 | 1/2 |
| Toggle | 1/2 | 0/1 | 0/0 |
| Radio group | 0/0 | 0/0 | 0/0 |
| Rich text | 0/0 | 0/0 | 0/0 |
| Other | 0/1 | 0/0 | 0/0 |
| Total | 28/59 | 27/38 | 5/9 |

File proof records the selected local file by name. The network fence prevents remote upload during a fill. The Poshmark photo matched the local input while the crop step remained behind its Apply control. [File read-back](../../src/prove.mjs), [network fence](../../src/guard.mjs), [Poshmark receipt](../../evidence/runs/offline-poshmark/opus.json), [fixture](../../fixtures/poshmark.html)

### 5. The two-second and ten-second targets

**Two seconds is realistic for observe and infer. Ten seconds to a fully proven form is unproven for most of this corpus.** Observe and infer finished under two seconds on all 51 included visits. Fifteen entries showed CAPTCHA, five showed account gates and one returned 404. No live job form reached full proof under ten seconds. Opus met ten seconds on all three of its successful runs, and one cached date picker met it. Qwen's fast partial fills include failed actions and unproven fields. [Run summary](../../evidence/summary.json), [per-run receipts](../../evidence/runs)

## What breaks the fast path

- **Data keys and action selection.** The measured Qwen prompt contained a fixed JSON example. Qwen copied its example ID and key on Select2 and jQuery UI, and returned literal values as keys on Facebook. It also used fill on file inputs and attempted custom options before opening their menus. The revised grammar binds IDs and keys to the live run. On a new three-field synthetic form, Qwen proved all three fields in one round, in 2.90 s after page ready. The corpus figures still describe the original prompt. [Select2](../../evidence/runs/custom-select2/local.json), [jQuery UI](../../evidence/runs/custom-jqueryui/local.json), [Facebook](../../evidence/runs/offline-facebook/local.json), [MongoDB](../../evidence/runs/greenhouse-mongodb/local.json), [revised smoke test](../../evidence/local-runtime-smoke.json)
- **Picker state and locator collisions.** In the original compiler, a nearby selected value displaced Facebook's literal Condition label. On flatpickr, multiple controls had the same placeholder and parent tags. The repair preserves a literal label and includes stable sibling position in the locator. Tests replay a picker with different values and two structurally identical text fields. The failed corpus entries had already used their three loads. [Facebook](../../evidence/runs/offline-facebook/cache.json), [flatpickr](../../evidence/runs/custom-flatpickr/cache.json), [regressions](../../test/compiler.test.mjs), [test receipt](../../evidence/tests.log)
- **Form requirements and taxonomy.** Figma, Datadog and MongoDB ask required questions beyond the shared profile. The selected Poshmark fixture exposes Electronics while both items ask for clothing. That leaves a category mismatch even when title, description and attached file match. [Figma](../../evidence/runs/greenhouse-figma/opus.json), [Datadog](../../evidence/runs/greenhouse-datadog/opus.json), [MongoDB](../../evidence/runs/greenhouse-mongodb/local.json), [Poshmark](../../evidence/runs/offline-poshmark/opus.json)
- **Gates and load variance.** The browser can observe some fields before a CAPTCHA appears. The runner stops at the gate. Workday's five account pages ended there. Four gated visits tried a programmatic form submission during site startup. The guard blocked each event. All 52 receipts recorded zero commit clicks, zero released writes and zero submit-endpoint requests. Ashby bootstrapped through named read-only GraphQL queries before the network fence closed. [Summary](../../evidence/summary.json), [Wealthfront](../../evidence/runs/lever-wealthfront/opus.json), [CMG](../../evidence/runs/lever-cmgx/opus.json), [NVIDIA](../../evidence/runs/workday-nvidia/opus.json), [Workday](../../evidence/runs/workday-workday/opus.json), [Ashby bootstrap](../../evidence/runs/ashby-openai/opus.json)

## What to build next

1. Re-measure the constrained model on a fresh set of forms, then make a custom picker selection a single typed intent backed by an observed opener and option. Custom dropdowns accounted for 19 unproven requested Qwen fields and six unproven requested Opus fields. [Breakdown](../../evidence/summary.json)
2. Prove the common ATS field set separately from a company's screening questions. Only three of eight eligible cache lookups hit, and none crossed companies. A common-field plan would let a second company reuse a proven name, email and resume binding while its distinct questions still need proof. [Cache counts](../../evidence/summary.json), [Greenhouse field inventories](../../evidence/runs)
3. Separate server readiness from first-token readiness. The measured server loaded in 2.12 s, then the first round took 53.65 s. Capture both clocks during warmup before the next comparison. [Server load](../../evidence/local-load.json), [first-round receipt](../../evidence/runs/greenhouse-stripe/local.json)

## Model view example

The measured Facebook view occupied 93 tokens. The same HTML was 6,515 bytes and 1,638 tokens. Playwright's accessibility snapshot used 123 tokens. The baseline labels on rows 7 and 8 expose the nearby-text bug that later affected cache replay. [Capture receipt](../../evidence/runs/offline-facebook/opus.json)

```text
# Marketplace
1 file image/*,image/heif,image/heic
2 file video/*
3 button Add photos or drag and drop
4 button Add video or drag and drop
5 text Title
6 text Price
7 dropdown Price = "Category"
8 dropdown Category = "Condition"
9 text Description
10 button More details Attract more interest by including more details.
# Page
11 button [STOP] Next
12 button [STOP] Save draft
```

## Commits

- `63ee2a1acfe81fff7ec014ebb1ae2b1f152e223d` builds the compiler and corpus benchmark.
- `c1913bd71f7062400a2e1db8bcd758950f664648` repairs picker and duplicate locators, adds per-frame AX diagnostics and constrains Qwen's actions. Six Chromium and copy tests passed. The separate Qwen smoke test also passed. The server stopped after both local runs. [Test log](../../evidence/tests.log), [test timing](../../evidence/test-timing.json), [corpus server stop](../../evidence/local-stop.json), [smoke test](../../evidence/local-runtime-smoke.json)
