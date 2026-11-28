# Windows Facebook dry certification

The installed Windows tray at `d38b00af` certified both items with the saved C8 replay and again with a fresh capture of the live Facebook create form. Both receipts say `certified`, `scriptAuthor: "fc"`, `modelCalls: 0`, and `commit: "Next"`. Each item matched all seven fields and recorded `commits: 0`. The offline judge also matched 7 of 7 fields with zero commit clicks for each item. The tray traces show one form open and one dry run per item. Both runs produced byte-identical task scripts and declarations. [Tray status](evidence/f27/tray-status.json), [saved replay receipt](evidence/f27/c8/learn-receipt.json), [fresh capture receipt](evidence/f27/fresh/learn-receipt.json)

## Timings

| Run | CLI command to certified receipt | CLI command to exit | Capture start to receipt | Shirt fields / commits | Boots fields / commits | Evidence |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| F27 saved C8 replay | 45.623 s | 46.350 s | | 7/7, 0 | 7/7, 0 | [Timing and task hashes](evidence/f27/c8/summary.json) |
| F23 saved C8 replay | 39.920 s | 40.351 s | | 7/7, 0 | 7/7, 0 | [Timing and task hashes](evidence/f23/c8-certified/summary.json) |
| F27 fresh capture | 44.181 s | 44.332 s | 94.980 s | 7/7, 0 | 7/7, 0 | [Timing and task hashes](evidence/f27/fresh/summary.json) |
| F23 fresh capture | 39.018 s | 39.305 s | 94.643 s | 7/7, 0 | 7/7, 0 | [Timing and task hashes](evidence/f23/fresh/summary.json) |
| C8 fresh pipeline | | | 147.10 s to tray teardown | 7/7, 0 | 7/7, 0 | [C8 pipeline timing](../../../task-compiler-2026-11-24/REPORT-C8.md#fresh-pipeline-timing) |

The F27 CLI runs took 5.703 s and 5.163 s longer than their F23 counterparts. The successful fresh pipeline took 0.337 s longer than F23 and 52.120 s less than C8. C8's clock includes a driver correction and tray teardown. F27's fresh pipeline took 114.934 s from the first capture attempt, including the retry. [F23 report](REPORT-F23.md), [F27 fresh timing](evidence/f27/fresh/summary.json)

The successful capture took 46.615 s, up from 21.072 s in F23. The tray made eight Category and Condition picker clicks, zero field writes, and zero commit clicks. The renderer used the new control attributes, menu rows and read-backs. The fresh replay HTML has a different SHA-256 from the saved C8 replay. [Capture walk](evidence/f27/capture/walk.jsonl), [replay HTML](evidence/f27/capture/replay.html)

## Retries

- The first compiler process reached the launcher's 20 s readiness limit with empty logs. The launcher stopped it before the CLI began. I raised the local readiness limit to 60 s. The next start took 9.795 s and the fresh start took 2.947 s. [Startup attempt](evidence/f27/c8-startup/timing.json), [retry timing](evidence/f27/c8/timing.json), [fresh timing](evidence/f27/fresh/timing.json)
- The first owned capture tab opened on `/marketplace`, as in F23. The tray ended that session with zero actions and zero commits, parked the tab on the create form, and captured the form on the next job. [First capture attempt](evidence/f27/capture-start/walk.jsonl), [successful capture](evidence/f27/capture/walk.jsonl)

## Versions and cleanup

Updated `F:\anorha-fc\fc` to `82b040567c1eb4f3a5fc1a1dc2fd72cf0f6c8e42` and `F:\anorha-fc\tray` to `d38b00af13b9a6a58b7d9b715735e5bb2bf74ab3`. The lockfiles matched, so both checkouts reused their dependencies. The CLI ran with `ps.exe` absent from PATH and the compiler ran without the `windows-procfs.mjs` preload. The installed tray build stayed at `d38b00af`. [Source update log](evidence/f27/source-update.log), [Windows launcher](evidence/f27/learn.ps1), [cleanup check](evidence/f27/cleanup.json)

Both source branches stayed clean. This lane created zero commits. The compiler stopped after each run. The final check found port 17923 closed, zero compiler or isolated Chromium processes, and an idle tray session. [Cleanup check](evidence/f27/cleanup.json)
