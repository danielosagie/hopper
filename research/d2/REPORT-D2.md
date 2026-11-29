# Hopper motion benchmark

The matrix has 298 scored trials out of 1,512. Chromium accounts for 298 and the B3 desktop for 0. The tables show the results available when this report was written. Missing trials and infrastructure failures have no task score.

Keep Hopper's current default. C+E+F is the candidate for a local rollout. It can end a wait at the expected state, handle fast pointer input locally, and buffer transient text while the model thinks. Reflex E has the most held-out wins against A among the available pairs. Coverage remains too sparse to select a winner.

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
| gpt-6.2-sol | A | n/a | 0/36 | 0 | n/a | n/a | n/a (0) | n/a | n/a | n/a |
| gpt-6.2-sol | B | n/a | 0/36 | 1 | n/a | n/a | n/a (0) | n/a | n/a | n/a |
| gpt-6.2-sol | C | n/a | 0/36 | 0 | n/a | n/a | n/a (0) | n/a | n/a | n/a |
| gpt-6.2-sol | D | n/a | 0/36 | 0 | n/a | n/a | n/a (0) | n/a | n/a | n/a |
| gpt-6.2-sol | E | n/a | 0/36 | 0 | n/a | n/a | n/a (0) | n/a | n/a | n/a |
| gpt-6.2-sol | F | n/a | 0/36 | 0 | n/a | n/a | n/a (0) | n/a | n/a | n/a |
| gpt-6.2-sol | C+E+F | n/a | 0/36 | 0 | n/a | n/a | n/a (0) | n/a | n/a | n/a |
| gpt-6-luna | A | 0/4 | 4/36 | 32 | 64.49 | 1.5 | n/a (0) | 0/1 | 150 | 516 |
| gpt-6-luna | B | 0/5 | 5/36 | 31 | 76.51 | 2.0 | n/a (0) | 1/3 | 220 | 482 |
| gpt-6-luna | C | n/a | 0/36 | 36 | n/a | n/a | n/a (0) | n/a | n/a | n/a |
| gpt-6-luna | D | 0/7 | 7/36 | 29 | 56.54 | 1.0 | n/a (0) | 0/1 | 100 | 524 |
| gpt-6-luna | E | 0/3 | 3/36 | 33 | 39.87 | 1.0 | n/a (0) | 0/0 | 70 | 519 |
| gpt-6-luna | F | 0/5 | 5/36 | 31 | 37.68 | 1.0 | n/a (0) | 0/0 | 90 | 527 |
| gpt-6-luna | C+E+F | 0/7 | 7/36 | 29 | 70.00 | 2.0 | n/a (0) | 0/3 | 130 | 528 |
| claude-opus-5-5 | A | 7/14 | 14/36 | 17 | 21.62 | 3.5 | 10518 (7) | 0/7 | 145 | 531 |
| claude-opus-5-5 | B | 9/15 | 15/36 | 11 | 17.54 | 3.0 | 7877 (9) | 2/6 | 310 | 537 |
| claude-opus-5-5 | C | 4/9 | 9/36 | 20 | 32.19 | 3.0 | 10519 (4) | 0/5 | 330 | 471 |
| claude-opus-5-5 | D | 15/17 | 17/36 | 13 | 13.11 | 2.0 | 1957 (16) | 0/1 | 200 | 532 |
| claude-opus-5-5 | E | 8/12 | 12/36 | 19 | 15.21 | 2.5 | 3824 (10) | 0/1 | 140 | 479 |
| claude-opus-5-5 | F | 9/16 | 16/36 | 14 | 19.47 | 3.0 | 7772 (10) | 0/6 | 175 | 530 |
| claude-opus-5-5 | C+E+F | 14/14 | 14/36 | 16 | 10.25 | 2.0 | 4735 (14) | 0/0 | 125 | 530 |

## Held-out results

| Model | Arm | Pass / scored | Scored / planned | Infra | Wall s | Calls | Reaction ms (n) | Missed / expired | CPU ms | RAM MiB |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| gpt-6.2-sol | A | n/a | 0/36 | 0 | n/a | n/a | n/a (0) | n/a | n/a | n/a |
| gpt-6.2-sol | B | n/a | 0/36 | 0 | n/a | n/a | n/a (0) | n/a | n/a | n/a |
| gpt-6.2-sol | C | n/a | 0/36 | 0 | n/a | n/a | n/a (0) | n/a | n/a | n/a |
| gpt-6.2-sol | D | n/a | 0/36 | 0 | n/a | n/a | n/a (0) | n/a | n/a | n/a |
| gpt-6.2-sol | E | n/a | 0/36 | 0 | n/a | n/a | n/a (0) | n/a | n/a | n/a |
| gpt-6.2-sol | F | n/a | 0/36 | 0 | n/a | n/a | n/a (0) | n/a | n/a | n/a |
| gpt-6.2-sol | C+E+F | n/a | 0/36 | 0 | n/a | n/a | n/a (0) | n/a | n/a | n/a |
| gpt-6-luna | A | 1/7 | 7/36 | 29 | 56.31 | 1.0 | 38940 (1) | 4/4 | 310 | 532 |
| gpt-6-luna | B | 1/4 | 4/36 | 32 | 35.37 | 1.0 | 34896 (1) | 2/2 | 175 | 517 |
| gpt-6-luna | C | 1/5 | 5/36 | 31 | 76.18 | 2.0 | 37015 (1) | 1/1 | 190 | 525 |
| gpt-6-luna | D | 0/4 | 4/36 | 32 | 57.66 | 1.5 | n/a (0) | 1/1 | 185 | 527 |
| gpt-6-luna | E | 2/7 | 7/36 | 29 | 47.06 | 1.0 | 59987 (2) | 2/2 | 360 | 501 |
| gpt-6-luna | F | 1/5 | 5/36 | 31 | 35.48 | 1.0 | 35240 (1) | 1/1 | 50 | 525 |
| gpt-6-luna | C+E+F | 1/3 | 3/36 | 33 | 39.24 | 1.0 | n/a (0) | 1/1 | 3350 | 524 |
| claude-opus-5-5 | A | 11/24 | 24/36 | 12 | 18.10 | 2.5 | 4637 (16) | 18/18 | 185 | 471 |
| claude-opus-5-5 | B | 11/21 | 21/36 | 15 | 23.31 | 2.0 | 4439 (10) | 11/11 | 400 | 534 |
| claude-opus-5-5 | C | 9/22 | 22/36 | 14 | 50.51 | 5.0 | 5738 (11) | 43/43 | 1210 | 533 |
| claude-opus-5-5 | D | 8/14 | 14/36 | 22 | 15.66 | 3.0 | 291 (16) | 7/7 | 310 | 513 |
| claude-opus-5-5 | E | 13/19 | 19/36 | 17 | 14.42 | 2.0 | 3515 (12) | 9/9 | 410 | 532 |
| claude-opus-5-5 | F | 8/18 | 18/36 | 18 | 33.59 | 7.5 | 4855 (9) | 29/29 | 440 | 500 |
| claude-opus-5-5 | C+E+F | 12/17 | 17/36 | 19 | 11.59 | 2.0 | 4681 (15) | 13/13 | 500 | 535 |

## Paired comparison with baseline

Each pair uses the same task, seed and model. A win means the other arm succeeded and A failed. A loss means A succeeded and the other arm failed.

| Split | Arm | Pairs | Wins | Losses |
| --- | --- | ---: | ---: | ---: |
| development | B | 9 | 0 | 0 |
| development | C | 5 | 0 | 0 |
| development | D | 12 | 4 | 0 |
| development | E | 7 | 1 | 1 |
| development | F | 14 | 0 | 0 |
| development | C+E+F | 9 | 4 | 0 |
| held-out | B | 15 | 1 | 1 |
| held-out | C | 18 | 1 | 1 |
| held-out | D | 6 | 0 | 0 |
| held-out | E | 17 | 4 | 0 |
| held-out | F | 10 | 1 | 0 |
| held-out | C+E+F | 14 | 3 | 0 |

## Run status

The four focused tests passed serially. The repository suite recorded 5 failing tests so far, including an upload telemetry assertion and approval-test timeouts. The extension test also failed on the starting commit. After the WSL restart, the two motion unit tests and the copy check passed. Both CDP integration tests hit their time limit while the host spent more than 90% of wall time stalled on disk I/O. [Original focused run](/mnt/f/hopper-d2/final-motion-tests.log) · [Repository run](/mnt/f/hopper-d2/serial-tests.log) · [Restart check](/mnt/f/hopper-d2/resume-focus.log)

The five native GTK fixtures passed in an isolated X11 smoke run. The host's storage guard blocked the archived B3 image. I rebuilt the desktop base from the B3 Dockerfile at `ef779eee2208c9187d1f7db03aa6eff638558c62`. Package setup was still running at the time of this report. [X11 smoke](/mnt/f/hopper-d2/gtk-native-smoke.log) · [Image build](/mnt/f/hopper-d2/desktop-build.log)

Codex startup stalled against the shared SQLite state. A separate state directory let Luna answer. Direct Sol probes timed out without returning a turn. The Sol command requested the ultrafast service tier. A resident Codex app server also timed out during initialization. [Codex state directory config](https://github.com/openai/codex/blob/main/codex-rs/config/src/config_toml.rs)

The code and receipts are on `d2`. The serial test gate and model matrix remain incomplete. No changes reached `master`.
