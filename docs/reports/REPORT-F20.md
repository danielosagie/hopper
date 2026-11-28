# Form Compiler F20

The recorded task found 695 roles on 15 board sources, kept 40, and reached the submit control on 39. It proved 324 of 363 supplied field values on the first pass. Five shared answers later matched all 80 fields that asked for them. All 128 browser audits verified zero submits, zero commit clicks, and zero released writes. [Run summary](../../evidence/f20/summary.json) · [Browser audits](../../evidence/f20/runs.json)

## Task API

- `POST /v1/tasks` takes `goal`, a flat `profile`, board URLs in `sources`, `criteria`, and `limit`. It returns HTTP 202 and a task ID. The CLI can start the task with `fc task start task.json`.
- `GET /v1/tasks/:id` returns progress, ranking decisions, attempt histories, and the approval queue. Each completed application links to its field proof and screenshot and names the commit control. The dashboard polls for updates. Public commits stay disabled.
- `POST /v1/tasks/:id/answers` takes an `answers` object keyed by question ID. The runner matches each answer to the recorded question, control type, and choices. It reopens affected forms from captured page responses and replaces their proof.

The runner checkpoints boards, ranking batches, applications, answers, and attempts in SQLite. Three browser slots serve the work in parallel. It checks robots.txt before external reads, reserves each public document once per task, and retries a failed unit once. A retry uses the captured response when the original read succeeded. The task has a 96-call model budget and a ten-minute wall limit for each execution pass. The named terminal errors are `task_model_limit` and `task_wall_time_limit`. [API and CLI](../../README.md#application-tasks) · [Task implementation](../../server/tasks.mjs)

## Recorded run

Anorha Test is a synthetic software engineer in New York. The ranking preferred New York and US locations, and excluded internships and several unrelated titles. The board set included Greenhouse, Lever, Rippling, and Personio. Twelve sources completed discovery, including two that yielded zero recognized postings. Ten produced roles. [Task input](../../evidence/f20/task.json) · [Board and role decisions](../../evidence/f20/initial.json)

| Measure | Initial | After four answers | After five answers |
| --- | ---: | ---: | ---: |
| Applications at submit control | 39 / 40 | 39 / 40 | 39 / 40 |
| Supplied values proved | 324 / 363 (89.3%) | 373 / 412 (90.5%) | 435 / 474 (91.8%) |
| Unproved fields and unanswered questions | 663 | 614 | 614 |
| Question occurrences shown to the profile owner | 615 | 566 | 566 |
| Applications with screenshots | 38 | 38 | 39 |
| Cumulative model calls | 47 | 47 | 47 |

The initial pass took 5 minutes 29 seconds. The first refill took 4 minutes 27 seconds and the second took 3 minutes 24 seconds. The total wall time was 14 minutes 27 seconds, including entry of the answers and the service restart between refill passes. The runner made eight ranking calls and 39 binding calls. The refills made zero model calls and zero public document loads. The local model stopped after the first recording. The campaign ledger recorded 60 distinct public document loads for the main run, with at most three per URL across lanes. [Initial results](../../evidence/f20/initial.json) · [First refill](../../evidence/f20/first-refill.json) · [Final results](../../evidence/f20/final.json) · [Load ledger](../../evidence/f20/load-budget.jsonl)

I checked the first ten applications in rank order with verified submit controls against the key frozen before the run. The sample covered nine Palantir forms and one Intenseye form. I reviewed three Intenseye labels separately because the frozen key omitted them. Across 89 supplied values, 79 proved and zero were wrong. Ten location widgets retained no selection after the lookup returned HTTP 200. [Frozen key](../../evidence/f20/answer-key.json) · [Sample review](../../evidence/f20/sample-review.json)

## Answers and restart

| Employer question | Answer selected | Fields proved |
| --- | --- | ---: |
| Veteran status | I decline to self-identify for protected veteran status | 31 / 31 |
| Gender | Decline to self-identify | 6 / 6 |
| Race | Decline to self-identify | 6 / 6 |
| Veteran status | Decline to self-identify | 6 / 6 |
| Disability status | I do not want to answer | 31 / 31 |

The first four answers refilled 37 distinct applications. The disability option refilled 31 of those and revealed a Name and Date on each form. Fc proved all 31 new Name fields against the profile and left the Date questions open. Those questions replaced the 31 disability questions in the unanswered count. [Selected answers and occurrences](../../evidence/f20/typed-answers.json) · [Field proof](../../evidence/f20/runs.json)

The restart test sent SIGKILL after one fixture application finished and the second reached its binder. The new process kept the first run ID and resumed the second from the capture. Both reached Submit. The test refilled both with the synthetic owner's pronouns and a displayed menu choice. The fixture server received one GET for the board, one GET for each application, and zero writes. The test also verified the named time and model errors and a robots denial retried once. [Restart and limit tests](../../test/f20.test.mjs) · [Test output](../../evidence/f20/tasks-tests.log)

## What broke

- The pilot found 229 roles and reached 11 submit controls. Several board URLs had exhausted the campaign budget. Figma's old board links redirected to another Greenhouse hostname for the same posting. Fc now uses the canonical posting URL. The pilot's guessed dropdown labels rarely matched. Fc now reads the actual choices before offering a shared answer. [Pilot results](../../evidence/f20/pilot/initial.json) · [Pilot answer receipts](../../evidence/f20/pilot/runs.json)
- In the recorded run, Coinbase returned HTTP 403, a Stripe redirect ran out of its campaign load budget, and Rippling's own board redirected to a site whose robots request returned HTTP 308. Airbnb and Robinhood loaded pages with no recognized role links. The Palantir Data Connectors application had already used its three loads, so the run skipped it after the retry. [Board and application attempts](../../evidence/f20/initial.json) · [Robots receipts](../../evidence/f20/robots.jsonl)
- The first recording driver missed the wording “I do not want to answer.” The second refill used that exact choice on the same task, after the local model stopped. One initial page screenshot timed out. The final queue has all 39 screenshots. [First pass log](../../evidence/f20/run.log) · [Second refill log](../../evidence/f20/followup.log)

The full serial suite passed 92 of 95 checks. An extension assertion saw an extra favicon request, and a GraphQL teardown check failed during the same suite. Both passed in the 12-check rerun. The final task and copy tests passed all three checks. [Full suite](../../evidence/f20/tests.log) · [Safety rerun](../../evidence/f20/safety-rerun.log) · [Task tests](../../evidence/f20/tasks-tests.log)

## Video

The recording uses headed Chromium windows under WSLg with fresh Playwright profiles. It shows the dashboard starting the task, live forms, the approval queue, both answer passes, and the field proof and zero submission audit. The edit labels the sped-up sections at 6x. FFprobe identified both files as 1920 by 900 H.264. The full cut runs 3 minutes 45 seconds and is 6.52 MB. The highlight runs 26.9 seconds. Both decoded without errors. [Media check](../../evidence/f20/media-check.json) · [Edit timeline](../../evidence/f20/video-timeline.json)

- [Full video](../../evidence/f20/long-task.mp4) and [highlight](../../evidence/f20/highlight.mp4)
- [Filling](../../evidence/f20/filling.png), [approval queue](../../evidence/f20/approval-queue.png), and [submission audit](../../evidence/f20/proof-audit.png)

## Commits

- `56b3391` Freeze the answer key for the dry task sample
- `59c83d2` Run durable dry application tasks with shared answers
- `26851c7` Keep task question IDs compact and preserve refill receipts
- `Record the public task run and video` adds the report and evidence.
