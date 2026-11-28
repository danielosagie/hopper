# Form Compiler F8

`POST /v1/extract` returned 61 of 61 checked values with node proof. Both offline `POST /v1/do` goals reached their final controls. Both public application runs reached their submit controls with partial field proof. Five of the six first-visit navigation goals reached their destinations with zero model calls.

## Extraction

I checked job titles and links against the rendered posting rows, document titles against the HTML title elements, and marketplace values against the fixture markup. The final pass used three live F5 pages, nine captured F5 pages, two offline marketplace fixtures, and one open-session replay. I replayed captured pages once their live URLs reached the three-load limit. [Expected values](../../evidence/f8/extract-expected.json), [final extraction receipts](../../evidence/f8/extract.jsonl), [benchmark runner](../../test/measure-f8.mjs)

| Mapping | Observations | Checked values | Median request | Median extraction | Model calls per request |
| --- | ---: | ---: | ---: | ---: | ---: |
| Cold | 6 | 18/18 | 623.18 ms | 454.16 ms | 1 |
| Warm | 9 | 43/43 | 97.54 ms | 3.58 ms | 0 |

A cold mapping means a new pair of page kind and schema. Request timing includes browser acquisition, page load when needed, and compilation. Extraction timing includes view construction, mapping, and value lookup. The warm session returned three values in 2.45 ms. The three live pages returned 8/8 values. BitGo reused the Box mapping in 622.99 ms. The Scale AI posting learned its mapping in 855.75 ms, and the Together AI posting reused it in 597.69 ms. [Final receipts](../../evidence/f8/extract.jsonl)

The first pass used URLs for job titles. Restricting the model's column choices fixed that error. The next pass exposed Greenhouse's title and location inside the same link. The compiler now uses the title paragraph, reads location separately, and leaves out the New badge. SQLite stores the mapping and reads each value again on a later page. A restart test covers reuse with changed values. [First pass](../../evidence/f8/extract-pilot.jsonl), [column pass](../../evidence/f8/extract-column-pass.jsonl), [tests](../../test/f8.test.mjs)

## Dry goals

| Goal | Final control | Proved fields | Unanswered required | Continuations | Model calls | Total |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Offline listing wizard | Publish | 4/4 | 0 | 2 | 1 | 2.856 s cold, 0.950 s with Qwen running |
| Offline Engineer application | Submit application | 5/5 | 0 | 1 | 0 | 0.243 s |
| Vercel Engineer application on Greenhouse | Apply | 5/11 | 4 | 0 | 1 | 8.669 s |
| Zoox Engineer application on Lever | Submit application | 4/5 | 1 | 0 | 1 | 4.945 s |

The listing also read back the title, price, and condition from its review screen. Vercel returned six value mismatches, including country and city selectors. Zoox returned a current-location mismatch and an unanswered resume field. The public runs used a synthetic profile without a resume. The form wizard test rejects a Next button that tries to send a POST, calls native submit, has a commit name, or uses a submit button type. Both offline runs and both public runs recorded zero released writes, zero commit clicks, and zero submissions. [Fixture receipts](../../evidence/f8/do.jsonl), [warm fixture receipts](../../evidence/f8/do-warm.jsonl), [public receipts](../../evidence/f8/do-live-pilot.jsonl), [dashboard capture](../../evidence/f8/goal-dashboard.png)

## First visits

The F5 BikeZap search page offered category links and no eligible listing. The planner kept choosing search, tips, and category links until it exhausted the load budget. The first of its eight model calls took 56.170 s, of which 54.418 s was model startup. F8 stops when a GET search produces no eligible listing. An offline replay of the same failure shape took 28 ms, used two document loads and zero model calls, and returned the reason. The BikeZap live URLs already had three loads. [F5 baseline](../../evidence/f5/goals.jsonl), [F8 replay](../../evidence/f8/first.jsonl)

| Public site | Goal | Before title rule changes | After title rule changes |
| --- | --- | --- | --- |
| Python docs | Library reference | Stopped, 5.254 s, 3 calls | Reached, 1.626 s, 0 calls |
| SQLite | SELECT | Reached, 1.633 s, 0 calls | Reached, 1.663 s, 0 calls |
| Go | A Tour of Go | Reached, 1.918 s, 0 calls | Reached, 1.674 s, 0 calls |
| Rust Book | Getting Started | Stopped, 3.486 s, 3 calls | Reached, 1.062 s, 0 calls |
| npm docs | npm CLI | Stopped, 0.516 s, 0 calls | Empty view, 1.914 s, 0 calls |
| Git reference | git-add | Stopped, 2.406 s, 2 calls | Reached, 1.789 s, 0 calls |

Both passes bypassed the learned site map. The title rules handle numbered link labels, command names in URL paths, and site names in document titles. The five completed goals had a median wall time of 1.663 s. Each used two document loads. The navigation planner permits one model call per document and three per goal. A test reaches the cap and checks that the error names `maxGoalModelCalls`, its value, and the goal. The npm follow-up reached another empty view. GNU returned HTTP 429. The PostgreSQL check stopped at an unavailable robots policy for a later HTTP hop. The F8 ledger records 54 live document reservations across 42 URLs. The highest cumulative count was three, including F5 and F7. [Before receipts](../../evidence/f8/first-pilot.jsonl), [after receipts](../../evidence/f8/first.jsonl), [robots checks](../../evidence/f8/robots.jsonl), [load ledger](../../evidence/f8/load-budget.jsonl)

## Start and verification

The [README](../../README.md) covers `fc serve`, every HTTP route, the SDK, the browser adapters, dry mode, and the dashboard. The CLI smoke test launched `fc serve`, listed runs with its bearer token, and got HTTP 403 from the submit route. `npm test` passed 41 tests. All local model servers stopped. [Test log](../../evidence/f8/tests.log), [shutdown check](../../evidence/f8/model-shutdown.json)

- `a320d14` adds extraction, dry goal runs, the navigation limits, fixtures, and documentation.
- The follow-up commit records this report and the benchmark receipts.

## Next bottleneck

Qwen startup took 55.915 s on the first extraction pass, versus 1.547 s on a later restart. That startup still sets the worst first-visit latency when a page requires a model call. With the model available, the next gap is live form proof. The two public goal runs proved 9 of 16 supplied values. [Startup sample](../../evidence/f8/extract-pilot.jsonl), [later sample](../../evidence/f8/extract.jsonl), [public goal receipts](../../evidence/f8/do-live-pilot.jsonl)
