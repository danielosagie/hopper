# Hopper motion benchmark

The matrix has 465 scored trials out of 1,512. Chromium accounts for 465 and the B3 desktop for 0. The tables show the results available when this report was written. Missing trials and infrastructure failures have no task score.

Use E for opt-in tasks with timed pointer actions. Opus passed 28/36 held-out browser trials with E, 18/36 with A, and 25/36 with C+E+F. E ran in a median of 8.0 s versus 18.1 s for A. Use the current default for general Hopper sessions. The browser evidence for E covers one complete model run.

C+E+F is the tested combination for local sessions that can use expectations, reflexes, or watchers. E gained 10 passes and lost 0 against A across 37 matched held-out trials. The combination gained 8 and lost 1 across 37.

## Executor modes

| Arm | Execution |
| --- | --- |
| A | Observe, ask the model for one action, dispatch it, and give the UI 230 ms before returning a new view. Resolve named controls immediately before dispatch. |
| B | Wait for a quiet DOM, zero running animations, and zero requests that started in the action window. Compare screenshots of the action region after successive frame gates, then return the changed controls and text. A timeout returns the latest signal values. |
| C | Take an action and a typed condition. Check DOM events and animation frames for visibility, enabled state, text, or a count threshold. Return the current observation when the condition holds or when the deadline expires. |
| D | Run up to six typed actions. Check guards before each action and stop on a failed guard or action. |
| E | Use local pointer control for a moving click target, hover menu, tracked target, or drag. Refresh geometry at each frame gate. The model receives the result after the controller finishes. |
| F | Subscribe to matching text appearing or disappearing and buffer up to 40 changes. Return the events with the next observation. |
| C+E+F | Use expectations for predicted state, reflexes for closed-loop control, and watchers for transient text in one executor. |

B uses a 34 ms quiet window, twice the 16.7 ms p95 frame interval sampled inside Chromium. It uses a 2,478 ms timeout derived from the slowest observed busy period, two p95 screenshot reads, and three quiet windows. The calibration sampled a real delayed fixture GET and running CSS or Web Animations on development tasks. The CDP request count includes all same-fixture requests that start after dispatch begins. Screenshot round trips can skip compositor frames. [Calibration](calibration.json)

| Signal | Samples | Median ms | p95 ms |
| --- | ---: | ---: | ---: |
| Frame interval inside Chromium | 72 | 16.70 | 16.70 |
| Wait for next frame | 60 | 5.86 | 15.46 |
| DOM mutation state | 60 | 1.20 | 2.05 |
| Running animations | 60 | 0.91 | 1.57 |
| Pending requests | 60 | 0.13 | 0.23 |
| Screenshot and digest | 60 | 25.07 | 969.42 |

## Task freeze and measurement

The task seed is 20261129. The three trial seeds are 1967, 4729, and 8303. The initial freeze was `8712d6b6c9f363981a757871b6ebefbedd999926`. A development diagnostic found that the canvas tracking overlay had the wrong origin. I aligned it and froze the scored inventory at `ae448931d104b83d84c75eadb31319e589d51b7a`. The 12 held-out fixtures and checkers are byte-identical across both commits. Opus 5.5 low authored them in one session in an empty directory with tools and MCP disabled. The development split has seven browser tasks and five native GTK tasks. [Author receipt](author.json) · [Inventory](../../bench/motion/inventory.json)

Wall time starts after the task opens and includes model calls and command-line startup. The runner gives the model up to 12 decisions. Reaction time starts at the fixture's visible marker and ends at its corresponding acted marker. Parentheses give the number of paired reaction samples. An expired event counts as missed when no act or timestamped observation matches the event's marker text. A fixture can use a marker name that differs from its displayed text, so missed counts are an approximation. CPU and RAM cover the local executor and browser or desktop runtime. Browser RAM is peak sampled RSS across its process tree. Desktop RAM is the container's current memory at the end of the episode. Model compute is outside both measurements. Time and resource columns give medians for scored trials.

## Screen capture

The 12-second recording shows the moving parcel and the undo snackbar at real speed. Both planners received the same simulated 3-second delay. Baseline A missed both. Reflex E claimed the parcel in 236 ms and clicked Undo in 318 ms after each appeared. These four scripted runs are outside the model tables. [Recording](reflex-vs-baseline.mp4) · [Trial receipts](demo-trials.json)

## Development results

| Model | Arm | Pass / scored | Scored / planned | Infra | Wall s | Calls | Reaction ms (n) | Missed / expired | CPU ms | RAM MiB |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| gpt-6.2-sol | A | n/a | 0/36 | 21 | n/a | n/a | n/a (0) | n/a | n/a | n/a |
| gpt-6.2-sol | B | n/a | 0/36 | 21 | n/a | n/a | n/a (0) | n/a | n/a | n/a |
| gpt-6.2-sol | C | n/a | 0/36 | 21 | n/a | n/a | n/a (0) | n/a | n/a | n/a |
| gpt-6.2-sol | D | n/a | 0/36 | 21 | n/a | n/a | n/a (0) | n/a | n/a | n/a |
| gpt-6.2-sol | E | n/a | 0/36 | 21 | n/a | n/a | n/a (0) | n/a | n/a | n/a |
| gpt-6.2-sol | F | n/a | 0/36 | 21 | n/a | n/a | n/a (0) | n/a | n/a | n/a |
| gpt-6.2-sol | C+E+F | n/a | 0/36 | 21 | n/a | n/a | n/a (0) | n/a | n/a | n/a |
| gpt-6-luna | A | 0/4 | 4/36 | 32 | 64.49 | 1.5 | n/a (0) | 0/1 | 150 | 516 |
| gpt-6-luna | B | 0/5 | 5/36 | 31 | 76.51 | 2.0 | n/a (0) | 1/3 | 220 | 482 |
| gpt-6-luna | C | n/a | 0/36 | 36 | n/a | n/a | n/a (0) | n/a | n/a | n/a |
| gpt-6-luna | D | 0/7 | 7/36 | 29 | 56.54 | 1.0 | n/a (0) | 0/1 | 100 | 524 |
| gpt-6-luna | E | 0/3 | 3/36 | 33 | 39.87 | 1.0 | n/a (0) | 0/0 | 70 | 519 |
| gpt-6-luna | F | 0/5 | 5/36 | 31 | 37.68 | 1.0 | n/a (0) | 0/0 | 90 | 527 |
| gpt-6-luna | C+E+F | 0/7 | 7/36 | 29 | 70.00 | 2.0 | n/a (0) | 0/3 | 130 | 528 |
| claude-opus-5-5 | A | 12/21 | 21/36 | 15 | 17.11 | 4.0 | 9734 (13) | 0/8 | 140 | 535 |
| claude-opus-5-5 | B | 12/21 | 21/36 | 15 | 17.04 | 3.0 | 6648 (12) | 3/9 | 310 | 539 |
| claude-opus-5-5 | C | 12/21 | 21/36 | 15 | 16.93 | 3.0 | 8129 (13) | 0/8 | 170 | 534 |
| claude-opus-5-5 | D | 18/21 | 21/36 | 15 | 13.11 | 2.0 | 1957 (20) | 0/1 | 460 | 536 |
| claude-opus-5-5 | E | 16/21 | 21/36 | 15 | 13.02 | 2.0 | 3386 (18) | 0/2 | 130 | 531 |
| claude-opus-5-5 | F | 12/21 | 21/36 | 15 | 15.61 | 3.0 | 7772 (14) | 0/7 | 160 | 533 |
| claude-opus-5-5 | C+E+F | 21/21 | 21/36 | 15 | 11.25 | 2.0 | 4305 (21) | 0/0 | 140 | 533 |

## Held-out results

| Model | Arm | Pass / scored | Scored / planned | Infra | Wall s | Calls | Reaction ms (n) | Missed / expired | CPU ms | RAM MiB |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| gpt-6.2-sol | A | n/a | 0/36 | 36 | n/a | n/a | n/a (0) | n/a | n/a | n/a |
| gpt-6.2-sol | B | n/a | 0/36 | 36 | n/a | n/a | n/a (0) | n/a | n/a | n/a |
| gpt-6.2-sol | C | n/a | 0/36 | 36 | n/a | n/a | n/a (0) | n/a | n/a | n/a |
| gpt-6.2-sol | D | n/a | 0/36 | 36 | n/a | n/a | n/a (0) | n/a | n/a | n/a |
| gpt-6.2-sol | E | n/a | 0/36 | 36 | n/a | n/a | n/a (0) | n/a | n/a | n/a |
| gpt-6.2-sol | F | n/a | 0/36 | 36 | n/a | n/a | n/a (0) | n/a | n/a | n/a |
| gpt-6.2-sol | C+E+F | n/a | 0/36 | 36 | n/a | n/a | n/a (0) | n/a | n/a | n/a |
| gpt-6-luna | A | 1/7 | 7/36 | 29 | 56.31 | 1.0 | 38940 (1) | 4/4 | 310 | 532 |
| gpt-6-luna | B | 1/4 | 4/36 | 32 | 35.37 | 1.0 | 34896 (1) | 2/2 | 175 | 517 |
| gpt-6-luna | C | 1/5 | 5/36 | 31 | 76.18 | 2.0 | 37015 (1) | 1/1 | 190 | 525 |
| gpt-6-luna | D | 0/4 | 4/36 | 32 | 57.66 | 1.5 | n/a (0) | 1/1 | 185 | 527 |
| gpt-6-luna | E | 2/7 | 7/36 | 29 | 47.06 | 1.0 | 59987 (2) | 2/2 | 360 | 501 |
| gpt-6-luna | F | 1/5 | 5/36 | 31 | 35.48 | 1.0 | 35240 (1) | 1/1 | 50 | 525 |
| gpt-6-luna | C+E+F | 1/3 | 3/36 | 33 | 39.24 | 1.0 | n/a (0) | 1/1 | 3350 | 524 |
| claude-opus-5-5 | A | 18/36 | 36/36 | 0 | 18.10 | 2.5 | 4592 (23) | 38/38 | 180 | 534 |
| claude-opus-5-5 | B | 18/36 | 36/36 | 0 | 22.00 | 2.5 | 4756 (16) | 32/32 | 390 | 541 |
| claude-opus-5-5 | C | 18/36 | 36/36 | 0 | 15.40 | 2.5 | 5076 (18) | 62/62 | 675 | 541 |
| claude-opus-5-5 | D | 24/36 | 36/36 | 0 | 14.96 | 3.0 | 487 (32) | 12/12 | 455 | 539 |
| claude-opus-5-5 | E | 28/36 | 36/36 | 0 | 7.96 | 2.0 | 3483 (25) | 16/16 | 140 | 536 |
| claude-opus-5-5 | F | 18/36 | 36/36 | 0 | 17.98 | 3.0 | 4143 (20) | 44/44 | 385 | 541 |
| claude-opus-5-5 | C+E+F | 25/36 | 36/36 | 0 | 10.83 | 2.0 | 4418 (28) | 22/22 | 565 | 543 |

## Paired comparison with baseline

Each pair uses the same task, seed and model. A win means the other arm succeeded and A failed. A loss means A succeeded and the other arm failed.

| Split | Arm | Pairs | Wins | Losses |
| --- | --- | ---: | ---: | ---: |
| development | B | 22 | 0 | 0 |
| development | C | 21 | 0 | 0 |
| development | D | 23 | 6 | 0 |
| development | E | 21 | 5 | 1 |
| development | F | 22 | 0 | 0 |
| development | C+E+F | 21 | 9 | 0 |
| held-out | B | 38 | 1 | 1 |
| held-out | C | 38 | 1 | 1 |
| held-out | D | 36 | 8 | 2 |
| held-out | E | 37 | 10 | 0 |
| held-out | F | 37 | 1 | 1 |
| held-out | C+E+F | 37 | 8 | 1 |

## Run status

The repository suite passed all 154 tests serially, and the docs suite passed all 25. The candidate against current master passed all 161 serial tests, including both CDP integration tests. These runs used Chromium 148.0.7778.96 and a short temporary path in RAM. [Merge candidate tests](/mnt/f/hopper-d2/resume-merged-serial.log) · [Docs tests](/mnt/f/hopper-d2/resume-merged-docs.log)

The local Xvfb check passed 5/5 native GTK tasks with a scripted C+E+F planner. The same check passed 5/5 inside the B3 base build stage with the B3 observer running. Scripted checks are outside the model tables. The B3 Dockerfile came from `ef779eee2208c9187d1f7db03aa6eff638558c62`. The host storage guard blocked the full B3 archive. The rebuilt images stalled during Docker export, which blocked the desktop model runs. [B3 task receipts](desktop-smoke.json) · [B3 check](/mnt/f/hopper-d2/resume-b3-build-smoke-retry.log) · [Container build](/mnt/f/hopper-d2/resume-desktop-cache.log)

Scored coverage by model is Opus 5.5 low 399/399 browser and 0/105 desktop, GPT-6 Luna 66/399 browser and 0/105 desktop, and GPT-6.2 Sol ultrafast 0/399 browser and 0/105 desktop. Both Codex CLI probes timed out after moving the planner scratch state to RAM. The browser recovery retained earlier scores and only retried missing or infrastructure-failed trials. Some timings come from the original worktree and some from the RAM copy on the same host. Use the paired results for task success. [Probe log](/mnt/f/hopper-d2/resume-ram-model-probes.log)

The merge scope is the local benchmark and its reproducible modes. E is the recommended opt-in mode from the complete Opus browser run. The Codex and desktop model coverage remains incomplete.
