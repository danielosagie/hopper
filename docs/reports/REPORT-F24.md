# Form Compiler F24

The recorded task reached 39 of 40 Submit controls across 14 companies. The fresh pass proved 378 of 413 supplied values. Replaying six captured forms raised proof to 390 of 419, or 93.1%. The first ten applications in rank order had zero wrong answers in 113 assignments after review. All 64 browser audits verified zero submits, zero commit clicks, and zero released writes. [Task](../../evidence/f24/verified/final.json), [review and audit](../../evidence/f24/verified/summary.json)

## Four Greenhouse boards

F21 built its application URLs from Greenhouse job IDs. Those URLs redirected to the employers' careers sites. When the public posting feed advertises an external URL with the same Greenhouse job ID, the task now uses that posting's Greenhouse embed. Fc checks robots.txt and runs the usual dry browser audit on the embed. [F21 receipts](../../evidence/f21/final.json), [Greenhouse integration guide](https://support.greenhouse.io/hc/en-us/articles/200721644-Choose-a-careers-page-integration-option), [routing code](../../server/task-postings.mjs)

| Board | F21 failure | Fresh posting at Submit |
| --- | --- | --- |
| Brex | The job redirected to Brex careers. Two attempts ended on the careers listing. | `8815476002` |
| Datadog | The careers detail page included a Greenhouse embed script. The browser never reached the application. | `8248968` |
| Elastic | The job redirected to Elastic's detail page. Navigation followed general site links and never found the form. | `8319141` |
| Roblox | The careers detail page exposed no relevant application action to Fc. | `8052466` |

Each listed replacement reached a verified **Submit application** control. An earlier Datadog probe reached an embed error page. The captured posting feed identified the replacement. All five probe audits recorded zero submits, commit clicks, and released writes. [Probe receipts](../../evidence/f24/board-probe.jsonl), [load ledger](../../evidence/f24/board-load-budget.jsonl), [robots receipts](../../evidence/f24/board-robots.jsonl)

## Work limits

The three-slot F20 run took 22.2 seconds at the 90th percentile per application, including retries. The 90th percentiles used for board discovery and ranking were 16.4 seconds in both cases. The budget rounds those figures up to 23, 17, and 17 seconds respectively. It allows two attempts, uses the configured browser pool up to the measured three slots, and budgets ranking as serial work on the local model. Each clustering batch gets one 55-second call. A pass gets 60 seconds of overhead and a 45-minute work tripwire. [F20 attempts](../../evidence/f20/final.json), [F21 attempts](../../evidence/f21/final.json), [budget calculation](../../server/task-timing.mjs)

At load 6 or swap use of 50%, the scheduler starts one unit at a time. Above 90% swap, it waits. The work clock credits the slowdown and pauses while the scheduler waits for swap. The named limits are `task_wall_time_limit` and `task_model_limit`. The API also retains a document reservation's `task_document_limit` code in the failed attempt. [Scheduler](../../server/tasks.mjs), [limit tests](../../test/f20.test.mjs), [pressure tests](../../test/f24.test.mjs)

The final fresh pass budget was 20m 35s. The pass ran for 4m 17s and used 119 seconds of its work budget. The work clock credited 137 seconds for slower scheduling. Browser application time in the fresh pass was 3.6 seconds at the median and 5.9 seconds at the 90th percentile across 39 audited forms. [Fresh pass receipts](../../evidence/f24/verified/initial.json)

## Employer questions

Fc asks the local model once per batch to confirm reusable meanings across the task. The request contains the employer's wording and the control format. The panel shows the exact wording of each variant. It offers only the choice labels common to every variant and rechecks the current control before filling. A cluster with no common label stays split into separate questions. [Classifier](../../server/task-clusters.mjs), [question panel](../../dashboard/dashboard.mjs), [choice checks](../../server/task-questions.mjs)

The labelled exercise uses 26 questions across three fictional employers, including different age thresholds, a named relocation destination, salary in a different currency, and source choices with no common answer. One local model call reduced the panel from 26 to 18 entries. The frozen answer fit every variant in 7 of 8 candidate clusters, or 87.5%. The panel offered all seven compatible groups and left the conflicting source choices separate. [Frozen question key](../../evidence/f24/question-key.json), [model review](../../evidence/f24/fixture-review.json)

| Questions per application at Submit | F20 final | F21 recording | F24 fresh pass | F24 after replay |
| --- | ---: | ---: | ---: | ---: |
| Employer occurrences | 410 / 39, 10.51 | 184 / 15, 12.27 | 185 / 39, 4.74 | 185 / 39, 4.74 |
| All occurrences | 566 / 39, 14.51 | 253 / 15, 16.87 | 269 / 39, 6.90 | 278 / 39, 7.13 |
| Answer groups per application | 564 / 39, 14.46 | 207 / 15, 13.80 | 223 / 39, 5.72 | 230 / 39, 5.90 |

The final fresh pass had two candidate wordings in one model batch. They produced zero clusters spanning employers, so the live share of compatible clusters has no denominator. The lower question count reflects the different forms. The six country selections revealed nine more demographic questions after replay. [F20 labels](../../evidence/f21/f20-final-questions.jsonl), [F21 counts](../../evidence/f21/summary.json), [F24 counts](../../evidence/f24/verified/summary.json)

## Recorded runs

All three F24 tasks used 15 fresh board URLs, a limit of 40, a company cap of 3, and the five saved F20 answers carried into F21. The last task used Jordan Example, a fresh synthetic owner. I checked load every minute and checked again before starting the task. The start reading was 5.68 load and 27.8% swap. The chapter captions show the load and swap measured during recording. [Final task input](../../evidence/f24/verified/task.json), [start checks](../../evidence/f24/verified/start-gate.jsonl), [chapter timing](../../evidence/f24/video-timeline.json)

| Measure | F20 final | F21 recording | F24 first | F24 second | F24 fresh | F24 after replay |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Boards read / requested | 12 / 15 | 11 / 15 | 9 / 15 | 15 / 15 | 14 / 15 | 14 / 15 |
| Roles found | 695 | 2,000 | 1,458 | 587 | 1,094 | 1,094 |
| Companies in queue | 4 | 9 | 8 | 15 | 14 | 14 |
| Companies at Submit | 4 | 5 | 8 | 15 | 14 | 14 |
| Applications at Submit / kept | 39 / 40 | 15 / 27 | 22 / 22 | 39 / 40 | 39 / 40 | 39 / 40 |
| Supplied values proved | 435 / 474, 91.8% | 132 / 152, 86.8% | 181 / 205, 88.3% | 380 / 406, 93.6% | 378 / 413, 91.5% | 390 / 419, 93.1% |
| Wrong answers / assignments in first 10 | 0 / 89 | 6 / 105 | 3 / 93 | 1 / 113 | 3 / 113 | 0 / 113 |
| Model calls | 47 | 47 | 31 | 47 | 47 | 47 |
| Wall time | 14m 27s | 17m 23s | 3m 15s | 4m 24s | 4m 17s | 7m 9s |
| Public document reservations | 60 | 80 | 54 | 70 | 69 | 69 |
| Verified dry audits | 128 / 128 | 55 / 55 | 49 / 49 | 56 / 56 | 58 / 58 | 64 / 64 |

The first F24 run used legal last names in three preferred last name fields. The second used a US sponsorship fact in one question that also covered Greece and Canada. The binder now uses separate preferred name facts and leaves multi-country sponsorship questions open. The binder assigned a full city and country value to three country menus in the final fresh sample. The menus stayed blank until replay. The final sample had one wording absent from the frozen prompt map, **Current State**. The selected New York matched the state in the frozen profile. [First review](../../evidence/f24/supplementary-review.json), [second review](../../evidence/f24/retry/supplementary-review.json), [final frozen key](../../evidence/f24/verified/answer-key.json), [state review](../../evidence/f24/verified/supplementary-review.json)

Point72 redirected to a careers site where robots.txt was unavailable. One ClearEdge application failed to load. Its retry hit the task's one-document reservation limit. The other 39 applications reached Submit. Xsolla and Filevine had six country menus labelled **What is your location?**. Fc now checks the menu shape and selects the profile country. All six read back United States. Filevine then proved six saved demographic answers. The 29 remaining misses were 26 files that the browser held without a site receipt and three values that did not read back. [Board and application attempts](../../evidence/f24/verified/final.json), [country menu replay](../../evidence/f24/verified/proof-replay-review.json)

The country replay ran for 29 seconds, used the same task ID, and made zero model calls and zero public document loads. The combined wall time includes the diagnosis and restart. The board public feeds used during preflight have their own ledger entries. I checked 303 distinct F24 reservations against the available campaign ledgers. Each of those canonical URLs had one total reservation. [Final load ledger](../../evidence/f24/verified/load-budget.jsonl), [preflight](../../evidence/f24/verified/preflight.jsonl), [campaign audit](../../evidence/f24/campaign-audit.json)

## Video and verification

The recordings use headed Chromium on dedicated Xvfb displays with fresh profiles. The full cut shows the task, the captured country menu replay, and the field proof audit. Real-time and sped-up chapters have separate labels. Both 1920 by 900 H.264 files decoded without errors. The full cut is 3m 05s and the highlight is 26.9 seconds. The 2x label appears on sped-up chapters. The nine chapters include their measured load and swap. [Full video](../../evidence/f24/long-task.mp4), [highlight](../../evidence/f24/highlight.mp4), [media checks](../../evidence/f24/media-check.json)

The serial suite passed all 108 tests. The shared-answer test refilled both fixture employers from the capture and rejected a choice that only one employer offered. The local model servers stopped after the recordings and the labelled exercise. [Test output](../../evidence/f24/tests.log), [model shutdown](../../evidence/f24/model-shutdown.json)

## Commits

- `a7bc49a` Freeze the dry task and question review keys
- `60ce211` Group application questions and size passes from measured work
- `6ab47a8` Freeze the second recorded task and review keys
- `f12bd0f` Check shared answer scope and retain task error codes
- `da8c29e` Keep preferred name variants tied to explicit facts
- `44a9640` Verify that tasks pause under swap pressure
- `ca7c1e2` Keep sponsorship answers scoped to one country
- `9bd4be5` Freeze the final recording input and review keys
- `f9e92d6` Confirm shared question meanings before grouping
- `ce8782b` Recognize employer name and available start date wording
- `e3879b7` Freeze the country menu replay key
- `85d793d` Use the profile country in country-only location menus
- `00fc2ad` Verify shared answers and label the replay footage
- `Record dry application results and video` adds this report and the evidence.
