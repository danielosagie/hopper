# Windows learner startup and capture entry

The tray's mapping route changed, so live verification requires a new build. Build the tray checkout at `a506764f66d268c7bf5d04b251020243d86ee488`. The three fresh-capture dry certifications are pending. This lane made zero live browser calls and zero commit clicks. [Tray SHA](../../F28.tray-sha)

## Startup

F27's first launcher reached its 20-second limit before the worker logged that it had bound the port. The worker loads its dependencies before binding and launches Chromium only after receiving a compile request. F27 left no phase timings for the failed process. F28 reproduced a startup timeout and narrowed it to the emitter import. The exact cause of the original F27 stall remains unconfirmed. [F27 timeout](evidence/f27/c8-startup/timing.json), [F28 timeout](evidence/f28/startup-timeout.txt), [Windows import probes](evidence/f28/windows-import-diagnostic.log)

The fc launcher now waits for an IPC message from the worker's loopback listen callback. It reports `FC_LEARNER_STARTUP_TIMEOUT` at 30 seconds, includes elapsed time and the last worker phase, and stops the worker. The worker registers for launcher disconnect before loading dependencies. The offline judge imports the shared branch check directly, which removes the model-runner imports, and loads the default fixture browser only when a caller supplies no launcher. The checks on the compiler pin, fixture configuration and authorization still run.

| Windows measurement | F27 code, three probes | F28 code, three launches |
| --- | ---: | ---: |
| Bare Node to script entry | | 22 to 23 ms |
| Node with tsx to worker entry | 191 to 1,099 ms | 187 to 222 ms |
| Git and configuration validation | 153 to 317 ms | 69 to 84 ms |
| Dependency imports | 2,694 to 2,879 ms | 1,418 to 1,507 ms |
| Fixture configuration read | 180 to 252 ms | 1 ms |
| Listener bind | 161 to 430 ms | 4 to 5 ms |
| Launch to readiness | 4,292 to 5,216 ms by log polling | 1,702 to 1,835 ms by IPC |
| Loopback probe after readiness | 451 to 647 ms | 5 to 34 ms |
| Separate headless Chromium launch after readiness | 261 to 407 ms | |

The final worker reached readiness on the first attempt in all three launches, in 1,835 ms, 1,702 ms and 1,710 ms. These were fresh processes on a running Windows host. An authenticated malformed compile request returned HTTP 400 in 34 ms, 6 ms and 5 ms. Each shutdown left the port closed and the worker stopped. [Baseline worker timings](evidence/f28/baseline), [baseline launcher timings](evidence/f28/baseline-launcher.jsonl), [final startup receipts](evidence/f28/windows-startup.jsonl), [cleanup](evidence/f28/cleanup.json)

## Capture entry

F27 sent `https://www.facebook.com/marketplace/create/item` to `/browser/job/start`. Connect keeps the existing document when the owned working tab is already on the requested origin. The tab was on `/marketplace`, so the capture driver ended the job and parked the tab on the form for its retry. [F27 first capture](evidence/f27/capture-start/walk.jsonl), [F27 capture driver](evidence/f27/capture.mjs)

The tray's mapping job checks `location.href` before returning the owned lease. If the URL differs from the declared entry, the tray navigates there once and checks the committed URL for up to five seconds. A mismatch returns `PROVE_MAPPING_ENTRY_UNREACHED` and releases the lease. The snapshot and text routes check the form before reading. The correction uses navigation with zero clicks.

## Tests

- Tray typecheck passed. All 21 targeted tray tests passed, including the reused same-origin tab, an entry that already matches, a query mismatch, a persistent redirect, lease cleanup, and zero-budget certification. The branch-coverage regression passed.
- All five fc startup and banned-copy tests passed. All seven targeted fc integration and extension tests passed on an isolated rerun. The full fc suite was stopped after an extension service-worker timeout.
- The Windows launcher ran three times against the final learner sources. The final cleanup found zero compiler listeners, learner processes, and isolated Chromium processes.

## Commits

- Tray `feat/task-compiler-20261124` at `a506764f66d268c7bf5d04b251020243d86ee488`.
- fc `master` at `b959cca1fd705054fc8fad8ec47833eb559d2fa4`.
