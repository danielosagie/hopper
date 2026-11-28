# Windows learner startup and dry certification

## Startup on F:

The median time to readiness fell from 2,827 ms to 428 ms under disk load and from 2,397 ms to 447 ms in quiet runs. The Windows startup observer launched a fresh Node 22.23.5 process each time. It disabled both the tsx transform cache and Node compile cache. Windows kept its filesystem cache. Quiet means the test's disk writers were off. Other host activity continued.

The load used 12 write-through threads that wrote random 1 MiB blocks to one 768 MiB file on F:. Before each launch, the disk counter sampled the current queue and write rate. The two sets saw different queue depths. All ten source probes in the table reached readiness. Two later traces of the old launcher reproduced the timeout at 30.009 seconds in `emitterImport` and 30.013 seconds in `judgeImport`. [Emitter timeout](evidence/f32/baseline-kernel-fresh-worktree.err), [judge timeout](evidence/f32/baseline-kernel-original-timeout.err) [Source probes](evidence/f32/baseline.jsonl), [final bundle probes](evidence/f32/bundle.jsonl), [disk load](evidence/f32/disk-load.ps1)

| Condition | Run | F: queue, source / bundle | Source imports, ms | Source ready, ms | Bundle listening, ms | Bundle imports, ms | Bundle warm, ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Quiet | 1 | 10 / 4 | 2,131 | 2,647 | 286 | 147 | 436 |
| Quiet | 2 | 9 / 6 | 2,325 | 2,626 | 295 | 149 | 447 |
| Quiet | 3 | 3 / 2 | 1,945 | 2,300 | 303 | 153 | 459 |
| Quiet | 4 | 6 / 2 | 2,047 | 2,397 | 293 | 144 | 439 |
| Quiet | 5 | 7 / 2 | 1,904 | 2,220 | 321 | 180 | 505 |
| Load | 1 | 13 / 3 | 2,181 | 2,534 | 269 | 135 | 406 |
| Load | 2 | 6 / 3 | 1,827 | 2,133 | 276 | 146 | 424 |
| Load | 3 | 16 / 4 | 2,696 | 3,016 | 289 | 137 | 428 |
| Load | 4 | 8 / 4 | 2,507 | 2,827 | 284 | 148 | 435 |
| Load | 5 | 14 / 5 | 3,120 | 3,448 | 286 | 146 | 434 |

Import time covers the emitter, browser adapter, manifest and strict judge. In the loaded source runs the emitter took 624 to 707 ms and the judge took 928 to 1,809 ms. With the bundle, those phases took 16 to 19 ms and 71 to 84 ms. The source clock starts at worker fork. The final bundle clock starts before the launcher validates the pin. All ten bundled probes received HTTP 400 for an authenticated malformed request after warm, then confirmed the worker had stopped.

Windows file tracing counted distinct F: files and read-request bytes in the worker process up to readiness. The source read 748 files in each of two separate traces. The bundle read two files in every trial, the bundle and the fixture configuration. The byte counts include requests served by the Windows file cache. [Source file traces](evidence/f32/baseline-kernel.jsonl), [bundle file traces](evidence/f32/bundle.jsonl)

| Condition | Source files | Source bytes | Bundle files | Bundle bytes |
| --- | ---: | ---: | ---: | ---: |
| Quiet | 748 | 34,618,645 | 2 | 8,599,172 |
| Load | 748 | 34,393,365 | 2 | 8,599,172 |

The separate file traces reached source readiness in 12.590 s with a sampled queue of 14 and in 2.930 s with the test load on and a sampled queue of 32.

## Bundle and readiness

`pnpm build:fc-learner <fc-checkout>` bundles the fc emitter, browser adapter and tray strict judge into one 8,599,169-byte Node 22 ESM file. The build checks the fc source tree and embeds its SHA. Before forking the worker, the launcher compares that SHA to the fc checkout. Chromium and the installed Playwright runtime stay separate. The worker loads Playwright on its first compile request. The startup clock ends before Chromium launches.

On the quiet cache probes, creating Node's compile cache took 451 ms to warm, compared with 406 ms in the paired uncached start. After that first write, the cache cut the median of three repeat starts from 430 ms to 302 ms. The launcher leaves the cache off by default for cold startup. [Compile cache probes](evidence/f32/cache-probe.jsonl)

The worker binds to loopback and reports listening before initializing the compiler. It reports warm once it has loaded the compiler, judge and fixture configuration. The fc launcher starts the CLI after warm and stops the worker when the CLI exits. The launcher reports `FC_LEARNER_STARTUP_TIMEOUT` with the elapsed time and last stage after 15 seconds. That limit is more than four times the slowest measured loaded source startup. [Build log](evidence/f32/build-final.log)

A Linux probe delayed the fixture read. The worker returned HTTP 503 to an authenticated malformed request while warming and HTTP 400 after warm. A request with an invalid token returned HTTP 403. [Readiness probe](evidence/f32/readiness-probe.jsonl)

The fc launcher owns startup because it knows the fixture configuration. It can warm as soon as that configuration exists. For these fresh captures, the runner started it after rendering each replay and invoked the CLI after warm. The installed CLI at `a506764f` used its existing local compiler endpoint.

The saved-replay check reproduced a three-second timeout during the Category click in bundled and unbundled mode. The fc emitter now allows ten seconds for those offline picker clicks, with the same route and click guards. The rebuilt worker passed the saved replay with seven fields and zero commit clicks on both items. [Source timeout](evidence/f32/replay-source.err), [offline replay receipt](evidence/f32/replay-probe.jsonl)

## Fresh captures on the installed tray

All three runs certified on the first attempt as `scriptAuthor: "fc"` with `modelCalls: 0`. Each capture matched the full create-form URL on the owned tab, made eight picker clicks and recorded zero field writes and zero commit clicks. Both items matched 7 of 7 fields in the offline judge and in the live dry run. The tab opened on the expected URL in run 1. The tray navigated there once in runs 2 and 3 before capture. The tray traces recorded one form open and one dry run for each item. [Installed tray status](evidence/f32/tray-status.json)

| Run | Disk load | Capture, s | Listening, ms | Warm, ms | Capture to receipt, s | Shirt fields / commits | Boots fields / commits | Proof |
| --- | --- | ---: | ---: | ---: | ---: | --- | --- | --- |
| 1 | On | 72.860 | 1,530 | 1,698 | 141.375 | 7/7, 0 | 7/7, 0 | [Receipt](evidence/f32/run-1/learn-receipt.json), [checks](evidence/f32/run-1/summary.json) |
| 2 | Off | 13.976 | 322 | 488 | 52.330 | 7/7, 0 | 7/7, 0 | [Receipt](evidence/f32/run-2/learn-receipt.json), [checks](evidence/f32/run-2/summary.json) |
| 3 | Off | 28.674 | 328 | 516 | 66.190 | 7/7, 0 | 7/7, 0 | [Receipt](evidence/f32/run-3/learn-receipt.json), [checks](evidence/f32/run-3/summary.json) |

The load ran from before the first capture through learner shutdown. The F: queue was 17 just before that learner launch and 24 during warmup. It peaked at 42 during the run. Windows deleted the load file before run 2. [Disk counters](evidence/f32/live-load.jsonl), [final cleanup](evidence/f32/cleanup-final.json)

## Commits and tests

- Tray `feat/task-compiler-20261124` at `13b65343e0d457c657bcfabc5073ec5d59724c36`. Typecheck and 81 targeted tests passed.
- fc `master` includes `f67821cb84247f357451f0d424b8f91c8515f27c` for launcher readiness and `6769b79d1a1772294ed515a60b41aa9f37790b6d` for the offline picker timeout. All 11 targeted fc tests passed. The Windows bundle pins `6769b79d1a1772294ed515a60b41aa9f37790b6d`. [fc tests](evidence/f32/fc-tests.log)
