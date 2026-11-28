# Form compiler F5

The site map completed 14 replays with every step matched. All 14 made zero model calls and finished under 3 s excluding document loads. Median processing time was 0.581 s and median document load time was 0.519 s. [Run receipts](../../evidence/f5/goals.jsonl)

## Page kinds and view sizes

The compiler reads visible elements from CDP snapshots and numbers eligible links, GET searches, pagination links, menus and tabs. It folds repeated rows into a template with a count, the first four rows and the first title match when it falls later. The planner can still match a row outside those examples. The page kind hashes the host family, normalized URL pattern and structural flags. Company slugs, posting IDs, form values and search parameter values stay out of the kind. [Page compiler](../../src/page-view.mjs)

The table counts sampled states with a compiled view, including failed routes and verification passes. Token counts use o200k_base. HTML is rendered document markup and AX is Playwright's accessibility snapshot. The compact column counts the numbered text. The JSON response also carries link references and application field labels. [Receipts](../../evidence/f5/goals.jsonl)

| Family | Kind | URL pattern | Samples | Compact median and range | HTML median | AX median |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| ashby | application shell | `/:company/:id/application` | 6 | 63 (61 to 66) | 11,981 | 435 |
| ashby | job board | `/:company` | 8 | 86 (75 to 100) | 27,406 | 5,997 |
| ashby | job board | `/:company/:id/application` | 2 | 69 (69 to 69) | 15,204 | 439 |
| ashby | job posting | `/:company/:id` | 8 | 108 (83 to 138) | 15,102 | 1,990 |
| ashby | page | `/:company` | 22 | 11 (9 to 11) | 29,492 | 0 |
| bikezap.in | search | `/` | 3 | 260 (260 to 268) | 21,550 | 5,188 |
| bikezap.in | search | `/electronics` | 1 | 241 (241 to 241) | 12,213 | 2,906 |
| bikezap.in | search | `/search` | 1 | 221 (221 to 221) | 9,620 | 2,021 |
| bikezap.in | search | `/search?q` | 4 | 221 (217 to 221) | 9,620 | 2,021 |
| bikezap.in | search | `/tips` | 1 | 360 (360 to 360) | 12,135 | 2,779 |
| careers.duolingo.com | page | `/` | 2 | 14 (14 to 14) | 2,020 | 0 |
| careers.robinhood.com | page | `/` | 6 | 197 (195 to 201) | 71,630 | 3,900 |
| craigslist | page | `/area/newyork` | 2 | 471 (471 to 471) | 19,786 | 16,916 |
| craigslist | page | `/search/area/newyork` | 2 | 18 (18 to 18) | 130,730 | 43 |
| developer.mozilla.org | page | `/en-US` | 3 | 305 (305 to 328) | 19,837 | 2,995 |
| developer.mozilla.org | page | `/en-US/docs/Web/API` | 3 | 547 (547 to 561) | 66,639 | 48,829 |
| developer.mozilla.org | page | `/en-US/docs/Web/API/Fetch_API` | 3 | 298 (298 to 315) | 20,134 | 4,789 |
| greenhouse | application | `/:company/jobs/:id` | 17 | 85 (45 to 114) | 27,131 | 2,931 |
| greenhouse | job board | `/:company` | 17 | 94 (72 to 116) | 21,098 | 5,170 |
| greenhouse | page | `/:company` | 2 | 13 (13 to 13) | 7,381 | 139 |
| lever | application | `/:company/:id/apply` | 11 | 42 (38 to 51) | 222,405 | 1,768 |
| lever | job board | `/:company` | 11 | 131 (69 to 200) | 220,138 | 3,270 |
| lever | job posting | `/:company/:id` | 11 | 56 (44 to 75) | 216,563 | 1,821 |
| stripe.com | page | `/careers/listing/ai-engineer/:id` | 2 | 161 (161 to 161) | 55,758 | 4,165 |
| stripe.com | results | `/careers/search` | 2 | 178 (178 to 178) | 120,636 | 3,486 |
| www.bonanza.com | results | `/` | 2 | 407 (398 to 416) | 41,690 | 6,058 |
| www.ecrater.com | listing | `/p/:listing` | 2 | 15 (15 to 15) | 2,944 | 2 |
| www.ecrater.com | results | `/` | 2 | 456 (431 to 480) | 12,936 | 6,550 |
| www.ecrater.com | results | `/filter.php?keywords` | 2 | 361 (361 to 361) | 22,442 | 10,874 |
| www.mercari.com | page | `/` | 2 | 12 (12 to 12) | 2,822 | 2 |
| www.mongodb.com | page | `/company/careers/teams` | 2 | 212 (212 to 212) | 146,054 | 1,927 |

## Live goals

Each cell gives outcome, then total/document load/processing seconds, one-minute host load at start and end, action steps, model calls, matching map steps over attempted steps, compact tokens in page order, and document load numbers in request order. The document load clock spans browser navigation through DOM readiness. Processing excludes that clock and HTML and AX token diagnostics. Redirect hops count as document loads. The receipts include per-stage timings and I/O pressure. Cold runs bypassed map lookup and still wrote observed edges. Cross-company first visits enabled the map. [Receipts](../../evidence/f5/goals.jsonl), [load ledger](../../evidence/f5/load-budget.jsonl)

| Goal | First visit | Map replay |
| --- | --- | --- |
| [greenhouse / reddit](https://job-boards.greenhouse.io/reddit) | Reached · 1.958/0.382/1.410 · 6.55 to 6.55 · 1 · 0 · 0/1 · 94/99 · 1/1 | Reached · 1.208/0.306/0.698 · 10.17 to 10.17 · 1 · 0 · 1/1 · 94/99 · 2/2 |
| [greenhouse / scaleai](https://job-boards.greenhouse.io/scaleai) | Reached · 1.502/0.664/0.640 · 6.99 to 6.99 · 1 · 0 · 0/1 · 86/45 · 1/1 | Reached · 1.202/0.332/0.657 · 9.99 to 9.99 · 1 · 0 · 1/1 · 86/45 · 2/2 |
| [greenhouse / anthropic](https://job-boards.greenhouse.io/anthropic) | Reached · 1.197/0.273/0.710 · 6.99 to 6.99 · 1 · 0 · 0/1 · 116/84 · 1/1 | Reached · 1.223/0.265/0.718 · 9.99 to 9.99 · 1 · 0 · 1/1 · 116/84 · 2/2 |
| [greenhouse / vercel](https://job-boards.greenhouse.io/vercel) | Reached · 2.978/1.616/0.995 · 9.93 to 9.62 · 1 · 0 · 0/1 · 107/90 · 1/1 | Reached · 1.269/0.652/0.336 · 9.57 to 9.57 · 1 · 0 · 1/1 · 107/90 · 2/2 |
| [greenhouse / togetherai](https://job-boards.greenhouse.io/togetherai) | Reached · 1.233/0.411/0.547 · 9.62 to 9.62 · 1 · 0 · 0/1 · 78/70 · 1/1 | Reached · 1.272/0.421/0.581 · 11.61 to 11.61 · 1 · 0 · 1/1 · 78/70 · 2/2 |
| [greenhouse / BitGo (cross-company first visit)](https://job-boards.greenhouse.io/BitGo) | Reached · 1.200/0.479/0.516 · 9.33 to 9.33 · 1 · 0 · 1/1 · 88/47 · 1/1 | Reached · 1.400/0.439/0.582 · 11.61 to 11.61 · 1 · 0 · 1/1 · 88/47 · 2/2 |
| [greenhouse / checkr (cross-company first visit)](https://job-boards.greenhouse.io/checkr) | Reached · 1.268/0.347/0.745 · 9.33 to 9.33 · 1 · 0 · 1/1 · 106/85 · 1/1 | Reached · 1.358/0.464/0.535 · 11.88 to 11.88 · 1 · 0 · 1/1 · 104/85 · 2/2 |
| [greenhouse / boxinc (cross-company first visit)](https://job-boards.greenhouse.io/boxinc) | Reached · 2.505/1.228/0.971 · 8.54 to 8.09 · 1 · 0 · 1/1 · 72/107 · 1/1 | Reached · 1.223/0.373/0.582 · 7.68 to 7.39 · 1 · 0 · 1/1 · 72/107 · 2/2 |
| [lever / wealthfront](https://jobs.lever.co/wealthfront) | Reached · 3.695/1.607/0.873 · 6.84 to 6.61 · 2 · 0 · 0/2 · 200/61/41 · 1/1/1 | Reached · 2.969/1.165/0.461 · 8.50 to 8.50 · 2 · 0 · 2/2 · 200/61/41 · 2/2/2 |
| [lever / palantir](https://jobs.lever.co/palantir) | Reached · 4.212/1.446/0.447 · 6.61 to 6.24 · 2 · 0 · 0/2 · 132/75/44 · 1/1/1 | Reached · 4.088/1.346/0.343 · 9.50 to 9.50 · 2 · 0 · 2/2 · 132/75/44 · 2/2/2 |
| [lever / zoox](https://jobs.lever.co/zoox) | Reached · 3.455/1.813/0.271 · 6.24 to 6.22 · 2 · 0 · 0/2 · 131/45/51 · 1/1/1 | Reached · 4.545/2.943/0.249 · 9.50 to 8.82 · 2 · 0 · 2/2 · 131/45/51 · 2/2/2 |
| [lever / cmgx](https://jobs.lever.co/cmgx) | Reached · 2.553/0.762/0.387 · 6.22 to 7.49 · 2 · 0 · 0/2 · 110/44/42 · 1/1/1 | Reached · 2.525/0.827/0.588 · 8.82 to 8.51 · 2 · 0 · 2/2 · 110/44/42 · 2/2/2 |
| [lever / sep (cross-company first visit)](https://jobs.lever.co/sep) | Reached · 3.431/1.445/0.742 · 8.09 to 7.68 · 2 · 0 · 2/2 · 69/56/38 · 1/1/1 | Reached · 3.463/1.534/0.240 · 7.39 to 7.39 · 2 · 0 · 2/2 · 69/56/38 · 2/2/2 |
| [ashby / hex](https://jobs.ashbyhq.com/hex) | Stopped · 4.669/1.024/3.486 · 8.66 to 8.28 · 2 · 0 · 0/2 · 95/138/69 · 1/1/1 | Stopped · 2.734/0.469/2.086 · 8.28 to 8.02 · 2 · 0 · 2/2 · 95/138/69 · 2/2/2 |
| [ashby / Perplexity](https://jobs.ashbyhq.com/Perplexity) | Stopped · 4.144/1.120/2.789 · 6.90 to 6.91 · 2 · 0 · 0/2 · 100/85/66 · 1/1/1 | Stopped · 3.142/0.553/2.359 · 7.24 to 7.24 · 2 · 0 · 1/2 · 100/85/66 · 2/2/2 |
| [ashby / workos](https://jobs.ashbyhq.com/workos) | Stopped · 2.820/0.443/2.230 · 6.91 to 6.91 · 2 · 0 · 0/2 · 75/83/63 · 1/1/1 | Stopped · 2.473/0.231/2.119 · 7.24 to 7.14 · 2 · 0 · 2/2 · 75/83/63 · 2/2/2 |
| [ashby / claylabs](https://jobs.ashbyhq.com/claylabs) | Gate · 4.317/1.385/2.749 · 6.80 to 6.73 · 2 · 0 · 0/2 · 78/131/61 · 1/1/1 | Gate · 2.430/0.224/2.032 · 6.73 to 6.35 · 2 · 0 · 2/2 · 78/131/61 · 2/2/2 |
| [ebay / linen shirt](https://www.ebay.com/) | Stopped · 0.357/0.000/0.357 · 7.70 to 7.70 · 0 · 0 · 0/0 · 0 · 0 | Stopped · 0.001/0.000/0.001 · 8.15 to 8.15 · 0 · 0 · 0/0 · 0 · 0 |
| [ebay / chelsea boots](https://www.ebay.com/) | Stopped · 0.001/0.000/0.001 · 7.70 to 7.70 · 0 · 0 · 0/0 · 0 · 0 | Stopped · 0.001/0.000/0.001 · 8.15 to 8.15 · 0 · 0 · 0/0 · 0 · 0 |
| [craigslist / bike](https://newyork.craigslist.org/) | Stopped · 2.307/1.010/0.912 · 7.70 to 9.57 · 1 · 0 · 0/1 · 471/18 · 1/1/1 | Stopped · 1.509/0.521/0.598 · 7.98 to 7.98 · 1 · 0 · 1/1 · 471/18 · 2/2/2 |
| [ecrater / bike](https://www.ecrater.com/) | Gate · 2.901/2.429/0.254 · 7.68 to 7.68 · 2 · 0 · 0/2 · 431/361/15 · 1/1/1 | Gate · 2.343/1.873/0.179 · 7.76 to 7.76 · 2 · 0 · 1/2 · 480/361/15 · 2/2/2 |
| [mdn / fetch](https://developer.mozilla.org/en-US/) | Reached · 3.635/0.985/2.019 · 9.57 to 10.17 · 2 · 1 · 0/2 · 305/547/298 · 1/1/1 | Reached · 2.146/0.573/1.033 · 7.98 to 8.38 · 2 · 0 · 2/2 · 305/547/298 · 2/2/2 |

### Other candidates

| Goal | First visit | Map replay |
| --- | --- | --- |
| [greenhouse / databricks](https://job-boards.greenhouse.io/databricks) | Stopped · 0.438/0.089/0.350 · 7.15 to 7.15 · 0 · 0 · 0/0 · 0 · 1 | Stopped · 0.068/0.067/0.001 · 9.59 to 9.59 · 0 · 0 · 0/0 · 0 · 2 |
| [greenhouse / duolingo](https://job-boards.greenhouse.io/duolingo) | Stopped · 0.457/0.332/0.104 · 7.15 to 7.15 · 0 · 0 · 0/0 · 14 · 1/1 | Stopped · 0.475/0.266/0.188 · 9.59 to 9.59 · 0 · 0 · 0/0 · 14 · 2/2 |
| [greenhouse / mongodb](https://job-boards.greenhouse.io/mongodb) | Stopped · 5.950/1.769/3.867 · 7.15 to 6.98 · 0 · 1 · 0/0 · 212 · 1/1/1 | Stopped · 2.547/0.593/1.474 · 9.59 to 9.59 · 0 · 1 · 0/0 · 212 · 2/2/2 |
| [greenhouse / stripe](https://job-boards.greenhouse.io/stripe) | Stopped · 4.135/0.990/2.475 · 6.74 to 6.74 · 1 · 2 · 0/1 · 178/161 · 1/1/1/1/1 | Stopped · 3.887/0.921/2.272 · 9.06 to 9.06 · 1 · 1 · 1/1 · 178/161 · 2/2/2/2/2 |
| [greenhouse / robinhood](https://job-boards.greenhouse.io/robinhood) | Stopped · 2.166/0.633/1.155 · 6.74 to 6.84 · 2 · 3 · 0/2 · 201/195/197 · 1/1 | Stopped · 1.242/0.586/0.245 · 9.06 to 8.50 · 2 · 1 · 2/2 · 201/195/197 · 2/2 |
| [ashby / notion](https://jobs.ashbyhq.com/notion) | Stopped · 1.670/0.439/1.190 · 7.49 to 7.85 · 0 · 0 · 0/0 · 11 · 1 | Stopped · 0.937/0.090/0.807 · 8.51 to 8.51 · 0 · 0 · 0/0 · 11 · 2 |
| [ashby / openai](https://jobs.ashbyhq.com/openai) | Stopped · 1.639/0.611/0.826 · 7.85 to 7.85 · 0 · 0 · 0/0 · 11 · 1 | Stopped · 1.103/0.088/0.824 · 8.51 to 8.15 · 0 · 0 · 0/0 · 11 · 2 |
| [ashby / ramp](https://jobs.ashbyhq.com/ramp) | Stopped · 0.989/0.115/0.812 · 7.94 to 7.94 · 0 · 0 · 0/0 · 10 · 1 | Stopped · 0.957/0.087/0.811 · 8.15 to 8.15 · 0 · 0 · 0/0 · 10 · 2 |
| [ashby / linear](https://jobs.ashbyhq.com/linear) | Stopped · 0.908/0.086/0.807 · 7.94 to 7.94 · 0 · 0 · 0/0 · 10 · 1 | Stopped · 0.900/0.077/0.807 · 8.15 to 8.15 · 0 · 0 · 0/0 · 10 · 2 |
| [pinkbike / bike](https://www.pinkbike.com/buysell/) | Stopped · 0.101/0.000/0.101 · 9.57 to 9.57 · 0 · 0 · 0/0 · 0 · 0 | Stopped · 0.001/0.000/0.001 · 7.98 to 7.98 · 0 · 0 · 0/0 · 0 · 0 |
| [greenhouse / webflow (cross-company first visit)](https://job-boards.greenhouse.io/webflow) | Stopped · 0.642/0.551/0.049 · 9.62 to 9.62 · 0 · 0 · 0/0 · 13 · 1 | Stopped · 0.424/0.140/0.242 · 11.88 to 11.88 · 0 · 0 · 0/0 · 13 · 2 |
| [mercari / bike](https://www.mercari.com/) | Gate · 0.315/0.058/0.229 · 9.62 to 9.62 · 0 · 0 · 0/0 · 12 · 1 | Gate · 0.095/0.064/0.006 · 11.88 to 11.88 · 0 · 0 · 0/0 · 12 · 2 |
| [bonanza / bike](https://www.bonanza.com/) | Stopped · 12.091/9.104/2.839 · 8.93 to 11.48 · 1 · 0 · 0/1 · 398 · 1/1 | Stopped · 2.678/1.817/0.500 · 11.52 to 11.52 · 1 · 0 · 0/1 · 416 · 2/2 |
| [ashby / modal](https://jobs.ashbyhq.com/modal) | Stopped · 3.656/0.450/3.165 · 12.29 to 12.58 · 0 · 0 · 0/0 · 10 · 1 | Stopped · 2.100/0.063/2.010 · 12.83 to 12.44 · 0 · 0 · 0/0 · 10 · 2 |
| [ashby / cohere](https://jobs.ashbyhq.com/cohere) | Stopped · 2.353/0.287/2.012 · 12.58 to 12.58 · 0 · 0 · 0/0 · 11 · 1 | Stopped · 2.188/0.052/2.085 · 12.44 to 12.44 · 0 · 0 · 0/0 · 11 · 2 |
| [ashby / ElevenLabs](https://jobs.ashbyhq.com/ElevenLabs) | Stopped · 2.280/0.197/2.013 · 12.38 to 12.38 · 0 · 0 · 0/0 · 11 · 1 | Stopped · 2.119/0.059/2.011 · 12.33 to 12.33 · 0 · 0 · 0/0 · 11 · 2 |
| [ashby / zapier](https://jobs.ashbyhq.com/zapier) | Stopped · 2.174/0.152/2.007 · 12.83 to 12.83 · 0 · 0 · 0/0 · 11 · 1 | Stopped · 2.083/0.061/2.007 · 12.46 to 12.46 · 0 · 0 · 0/0 · 11 · 2 |
| [bikezap / bike](https://bikezap.in/) | Stopped · 63.157/1.705/60.797 · 16.50 to 10.60 · 9 · 8 · 0/9 · 260/221/221/221/360/268/221/217/241 · 1/1/1/2/1/2/3/1 | Stopped · 0.342/0.082/0.116 · 10.60 to 10.60 · 1 · 0 · 0/1 · 260 · 3 |
| [ashby / retool](https://jobs.ashbyhq.com/retool) | Gate · 0.151/0.095/0.023 · 6.91 to 7.24 · 0 · 0 · 0/0 · 9 · 1 | Gate · 0.131/0.095/0.011 · 7.14 to 7.14 · 0 · 0 · 0/0 · 9 · 2 |

### Follow-up runs

| Goal | Verification |
| --- | --- |
| greenhouse/reddit | Reached · 2.104/0.700/1.191 · 11.48 to 11.48 · 1 · 0 · 1/1 · 94/114 · 3/3 |
| lever/sep | Reached · 5.914/4.092/0.609 · 11.28 to 11.50 · 2 · 0 · 2/2 · 69/56/38 · 3/3/3 |
| mdn/fetch | Reached · 2.472/0.911/1.020 · 11.50 to 10.90 · 2 · 0 · 2/2 · 328/561/315 · 3/3/3 |
| ashby/modal | Stopped · 3.463/0.580/2.855 · 17.56 to 17.68 · 0 · 0 · 0/0 · 10 · 3 |
| ashby/cohere | Stopped · 2.234/0.167/2.012 · 17.68 to 18.27 · 0 · 0 · 0/0 · 11 · 3 |
| ashby/ElevenLabs | Stopped · 2.174/0.117/2.011 · 18.27 to 19.77 · 0 · 0 · 0/0 · 11 · 3 |
| ashby/zapier | Stopped · 2.116/0.087/2.010 · 19.77 to 19.54 · 0 · 0 · 0/0 · 11 · 3 |

## Cross-company reuse

- Greenhouse. 3 new boards reached the form on their first visit and matched the single edge learned at Reddit. The job detail contains the application fields on the same document.
- Lever. The saved Wealthfront route matched both steps on Palantir, Zoox and CMGX. SEP matched both on its first visit. The posting and application are separate GET pages.
- Ashby. Replay matched both links at hex, workos, claylabs. The application routes loaded as shells without the form fields. Ashby contributed zero rendered applications to the target.

The planner resolves a stored locator in the current document and checks the next page kind. It ranks mapped paths by distance to a previously reached goal. If the current view has no reusable action or applicable rule, one schema-constrained model call can choose a numbered action. [Planner](../../server/navigation.mjs), [site map data](../../evidence/f5/site-map.json)

## Navigate API

`POST /v1/navigate` takes `url`, `goal` and optional `data`. Use the local bearer token.

```js
const run = await fc.navigate(
  'https://job-boards.greenhouse.io/reddit',
  'Open the application for the first job whose title contains "Engineer".',
);
console.log(run.status, run.runId, run.view?.url, run.path, run.modelCalls);
```

The response includes `view`, `path`, `pages`, `reached`, `modelCalls`, `timings`, `map`, `safety` and `runId`. `GET /v1/runs/:id` opens the stored trace. `GET /v1/site-map` returns transitions and recent navigation runs. The dashboard opens the run trace from the Site map page. [SDK](../../sdk/index.mjs), [dashboard screenshot](../../evidence/f5/site-map.png)

## Safety and load budget

The ledger records 186 document load reservations across 90 URLs. The highest URL count was 3. The runner spaces document loads on each origin by at least 900 ms during a pass. It checks robots before each document and dynamic read. It checks HTTP redirects before loading their targets. It stops on account and verification gates. The local Qwen server shut down after the benchmark.

The browser builds GET search URLs from observed forms and opens public application links using GET. It leaves forms untouched and closes the request fence while opening a menu or tab. The 89 goal receipts recorded zero released writes, zero commit clicks and zero submissions. Offline tests verify that a POST form and a redirect to a protected purchase URL never reach the server. [Browser guard](../../src/navigation-guard.mjs), [robots receipts](../../evidence/f5/robots.jsonl), [denied paths](../../evidence/f5/denials.jsonl), [load ledger](../../evidence/f5/load-budget.jsonl)

## What broke

- Ashby's initial HTML contained the job data, but Chromium classified the Vite manifest as an `other` resource. Allowing the specific CDN manifest over GET restored the job board and posting. Hex, Perplexity, WorkOS and Clay reached a public application URL. Each returned a shell without form fields when the guard blocked POST. Ashby's robots rules disallow its `/api/` paths. [Browser diagnostics](../../evidence/f5/ashby-follow-up.json), [robots rules](https://jobs.ashbyhq.com/robots.txt)
- eBay's robots file requires permission for automated access. Both search terms recorded zero document loads. New York Craigslist rendered its for-sale page without an eligible GET search field in the compiled view. The run stopped there. [eBay robots.txt](https://www.ebay.com/robots.txt), [live receipts](../../evidence/f5/goals.jsonl)
- eCrater returned search results and then HTTP 403 at the first listing. Mercari returned a verification page at its home URL. Pinkbike's robots file returned HTTP 403. Bonanza disallowed its search endpoint. BikeZap returned a category page and no public listing for the query. The earlier planner revisited its search URL until the load budget stopped it. The final guard refuses a second load of the same document in one run. [Live receipts](../../evidence/f5/goals.jsonl), [robots decisions](../../evidence/f5/denials.jsonl)
- Several Greenhouse URLs redirected to company-owned career pages. They did not share the hosted board's structure. The first two pilot runs also hit a SQLite error when saving a navigation run without a form fingerprint. The service now stores a null fingerprint for navigation runs. The pilot visits remain in the load ledger. [Pilot receipts](../../evidence/f5/pilot.jsonl), [store](../../server/store.mjs)

## Next build

1. **F6.** Run the form engine through the extension CDP adapter. Verify the request fence on the extension transport and measure tracing against the bare engine.
2. Add navigation fixtures for JavaScript-only search and application shells. Record the exact blocked request class when a public page fails to render.

## Commits and verification

- `265387d` merges F3 into F4 and preserves the F4 file-selection proof and binding schema. The merged suite passed 24 tests.
- `2f95eb0` adds navigation, the SQLite site map, the dashboard, the benchmark runner and the navigation tests.
- The final `npm test` passed all 27 tests in 37.09 s. An earlier run concurrent with the live benchmark missed a blocked upload request in the F4 fixture. The final suite ran after the live browser jobs ended. [Test log](../../evidence/f5/tests.log)
- The benchmark receipts include the early runs and later fixes. The verification rows rerun the final route checks for Greenhouse, Lever and MDN. [Receipts](../../evidence/f5/goals.jsonl)
