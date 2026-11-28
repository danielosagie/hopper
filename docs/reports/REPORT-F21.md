# Form Compiler F21

The recorded run kept 27 roles across nine companies and reached Submit on 15 applications. All 55 browser audits verified zero submits, commit clicks, and released writes. A review found six wrong answers on three Affirm forms. After correcting the binder, replaying the same ten reviewed forms produced zero wrong answers. [Recorded task](../../evidence/f21/final.json) · [Review and audit](../../evidence/f21/summary.json)

## Ranking

The task scores title, level, and location against the profile and requested criteria. It checks posting text for experience minimums and stated skills, then asks the local model for one fit score per candidate in each batch. Public Greenhouse and Lever feeds provide posting text where available. The runner checks robots.txt before fetching them. `perCompanyCap` defaults to 3. The ranking applies a 15-point penalty to similar titles after selecting a role at the same company. **Why this role** shows the fit reasons in the queue. [Task API](../../README.md#application-tasks) · [Greenhouse Job Board API](https://docs.greenhouse.io/job-board.html#list-jobs) · [Lever Postings API](https://github.com/lever/postings-api#get-a-list-of-postings)

| F20 board capture, zero new loads | F20 ranking | F21 ranking |
| --- | ---: | ---: |
| Roles kept | 40 | 19 |
| Companies kept | 4 | 8 |
| Companies in the first ten | 2 | 5 |
| Palantir roles in the first ten | 9 | 3 |
| Strong roles above weak roles in the frozen fit review | 26/42, with 4 ties | 42/42 |

I reran the local model on the F20 capture with seven batch calls and zero board or application loads. The capture has title and location data for 695 roles and no posting requirements. A separate replay with F20's model scores held fixed gave the same results in the table. The fit key has six strong roles, seven weak roles, and two uncertain roles. The comparison uses all strong and weak pairs before the company cap. The fresh run read posting feeds for eleven boards and used 19 ranking calls across 18 batches. One call returned `EPIPE` and succeeded on retry. [Frozen fit key](../../evidence/f21/fit-key.json) · [Model replay](../../evidence/f21/ranking-model-replay.json) · [Replay with fixed scores](../../evidence/f21/ranking-replay.json) · [Fresh board receipts](../../evidence/f21/final.json)

## Questions

I froze labels for all 663 initial and 614 final F20 needs before editing the binder. The table counts the occurrences in the question panel on the 39 applications that reached Submit. A profile-backed field that already had an answer and failed read-back stays in the field proof. [Initial labels](../../evidence/f21/f20-initial-questions.jsonl) · [Final labels](../../evidence/f21/f20-final-questions.jsonl)

| Questions shown per application | F20 initial | F20 after five answers | F21 replay of the same 39 forms |
| --- | ---: | ---: | ---: |
| Answerable from the profile | 63 / 1.62 | 63 / 1.62 | 0 / 0.00 |
| Answerable from an answer given in the task | 80 / 2.05 | 0 / 0.00 | 0 / 0.00 |
| Demographic or consent | 62 / 1.59 | 93 / 2.38 | 93 / 2.38 |
| Employer question | 410 / 10.51 | 410 / 10.51 | 410 / 10.51 |
| Total occurrences / per application | 615 / 15.77 | 566 / 14.51 | 503 / 12.90 |

The answer bank saves owner-supplied answers in local SQLite by profile ID or email. It matches the question, control shape, and displayed choices. Employer agreements stay scoped to their application. The replay proved all 80 uses of the five saved answers. It also proved 62 authorization and sponsorship choices against the profile and the captured New York posting locations. The remaining profile-backed question became a location assignment. Its picker offered no matching choice, and the receipt kept it open as a proof miss. [F20 replay receipts](../../evidence/f21/f20-question-replay.jsonl)

The fresh forms asked more questions per application. In the recorded panel, 9 occurrences had facts in the profile, 8 matched saved answers, 52 concerned demographics or consent, and 184 came from the employer. On replay, the binder proved all eight saved gender answers after accepting the two spellings of the same decline option. It also filled three current-country fields and left the preferred-name fields open for the owner to answer. The panel fell to 245 occurrences across the same 15 applications, with 6 profile-backed, 52 demographic or consent, and 187 employer occurrences. Several multi-select recruiting questions still appear as separate checkbox fields. [Fresh run and replay totals](../../evidence/f21/summary.json) · [Fresh replay receipts](../../evidence/f21/recorded-question-replay.jsonl)

## Extension parity

Each F18 URL had already used all three loads. F18's three missing Greenhouse location fields and two missing Lever location fields depended on XHR after the extension sealed the document. The three held résumés also lacked a site receipt in headless and hosted. [F18 extension receipts](../../evidence/f18/final/extension.jsonl) · [F18 ledger](../../evidence/f18/final/load-budget.jsonl)

The extension can now answer an exact location lookup with a configured public JSON response inside the page. The profile deny rule and document policy still block browser egress. It uses the same option picker and read-back that prove live results. Both fresh Lever forms proved location in both adapters. Both adapters left the three replacement Greenhouse location fields open. [Local response implementation](../../extension/offline-location.js) · [Replacement forms](../../evidence/f21/parity/cases.json) · [Paired receipts](../../evidence/f21/parity/results.jsonl)

| Adapter | F18 assigned values proved | F21 replacement values proved | F21 location fields proved |
| --- | ---: | ---: | ---: |
| Headless | 47 / 50 | 36 / 53 | 2 |
| Extension | 42 / 50 | 40 / 53 | 2 |
| Hosted | 47 / 50 | | |

The ten replacement runs each had a verified dry audit and used one document load per adapter. The extension released zero post-hydration requests. The fixtures cover exact URL matching and verify that an unmatched query or a POST still fails under the document policy. [Replacement ledger](../../evidence/f21/parity/load-budget.jsonl) · [Tests](../../test/f21.test.mjs)

## Recorded run

Morgan Example is a synthetic software engineer in New York. The task started with 15 fresh source URLs, a limit of 40, a company cap of 3, and the five answers from F20. Eleven boards produced 2,000 roles. Two sources returned 404, and two failed during redirect and retry. Nine companies contributed eligible roles. The forms for Brex, Datadog, Elastic, and Roblox failed to reach an audited Submit control. [Task input](../../evidence/f21/task.json) · [Board and application attempts](../../evidence/f21/final.json)

| Measure | F20 final | F21 recording |
| --- | ---: | ---: |
| Companies in queue | 4 | 9 |
| Applications at Submit | 39 / 40 | 15 / 27 |
| Supplied values proved | 435 / 474, 91.8% | 132 / 152, 86.8% |
| Wrong answers in the first ten at Submit | 0 / 89 assignments | 6 / 105 assignments |
| Questions per application at Submit | 14.51 | 16.87 |
| Model calls | 47 | 47 |
| Wall time | 14m 27s | 17m 23s |
| Verified dry audits | 128 / 128 | 55 / 55 |

The first pass reached the ten-minute limit with four applications at Submit. The recorder stalled during shutdown. I stopped it after saving the footage and continued the same task from a copy of its SQLite checkpoint. The continuation took 1m 12s and used the captured responses for previously loaded documents. I disabled the local model for the continuation. The wall time includes the restart and the pause between passes. The live ledger has 80 document reservations, including posting feeds and redirects. Each canonical URL appears once in this run. [First pass](../../evidence/f21/initial.json) · [Continuation log](../../evidence/f21/continuation.log) · [Final progress and attempts](../../evidence/f21/final.json) · [Load ledger](../../evidence/f21/load-budget.jsonl)

I froze the candidate facts and field key before the run. The frozen key missed two Affirm sponsorship labels, which I reviewed separately against the recorded profile. Three forms received the legal first name in a preferred-name field and the work authorization value in a future sponsorship field. The corrected binder asks for a preferred name and uses the explicit sponsorship fact. The replay reached the same 15 Submit controls, proved 142 of 160 assigned values, and recorded zero wrong answers in 110 assignments on the same ten reviewed forms. [Frozen key](../../evidence/f21/answer-key.json) · [Field review](../../evidence/f21/summary.json)

The serial suite passed all 100 tests. An earlier focused run exceeded the 35-second limit test while the browser and model were recording. A separate focused run recorded an extra Chromium favicon event in the extension fence test. Both checks passed in the final runs. The local model stopped after the first recording pass and after the ranking replay. [Serial test output](../../evidence/f21/tests.log) · [Focused test output](../../evidence/f21/focused-tests.log)

## Video

Headed Chromium ran under WSLg in dedicated scratch profiles. The edit labels the 5x sections. Both 1920 by 900 H.264 files decoded without errors. The full cut runs 3m 20s and is 6.0 MB. The highlight runs 25.9s. [Media check](../../evidence/f21/media-check.json) · [Edit timeline](../../evidence/f21/video-timeline.json)

- [Long task](../../evidence/f21/long-task.mp4) and [highlight](../../evidence/f21/highlight.mp4)
- [Filling](../../evidence/f21/filling.png), [approval queue](../../evidence/f21/approval-queue.png), and [submission audit](../../evidence/f21/proof-audit.png)

## Commits

- `4c5939f` Freeze the question labels and ranking review key
- `46bf148` Freeze the recorded task input and review key
- `12706ed` Rank applications across companies and reuse saved profile answers
- `b3bdaf6` Correct preferred names and sponsorship answers
- `0b0adc9` Check that preferred names come from the profile
- `Record the ranking, replay and application results` adds this report and the evidence.
