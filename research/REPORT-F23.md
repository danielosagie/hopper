# Facebook Marketplace dry certification on Windows

The installed tray at `f934796c` certified both C6 items using the saved C8 replay and a new capture of the live Facebook form. Fc wrote both scripts with zero model calls. Each item matched 7 of 7 fields and stopped before `Next` with zero commits. [Installed tray status](evidence/f23/tray-status.json)

## Learn results

| Capture used for compilation | CLI start to certified receipt | CLI start to exit | Shirt fields / commits | Boots fields / commits |
| --- | ---: | ---: | ---: | ---: |
| Saved C8 replay | 39.920 s | 40.351 s | 7/7, 0 | 7/7, 0 |
| Fresh live capture | 39.018 s | 39.305 s | 7/7, 0 | 7/7, 0 |

Both receipts report `certified`, `scriptAuthor: "fc"`, `modelCalls: 0`, and `commit: "Next"`. The offline judge also matched all seven fields on each item and counted zero commit clicks. The tray traces show one form open and one dry run per item. Both captures produced byte-identical scripts and declarations. [C8 replay receipt](evidence/f23/c8-certified/learn-receipt.json) · [C8 replay timing and traces](evidence/f23/c8-certified) · [Fresh capture receipt](evidence/f23/fresh/learn-receipt.json) · [Fresh capture timing and traces](evidence/f23/fresh)

The two CLI-to-receipt runs took 107.180 s and 108.082 s less than C8's 147.10 s pipeline. They took 17.001 s and 17.903 s less than F16's 56.921 s saved-replay pipeline. C8's clock includes capture and a driver correction. F16's clock starts with the saved replay and ends after tray teardown. The fresh F23 run took 94.643 s from the start of capture to the certified receipt, including fixture rendering and service startup. That was 52.457 s less than C8. [C8 timing](../../../task-compiler-2026-11-24/REPORT-C8.md#fresh-pipeline-timing) · [F16 timing](REPORT-F16.md#tray-emitter-and-certification) · [Fresh timing](evidence/f23/fresh/summary.json)

## Fresh capture

The tray captured the live create form in 21.072 s. Its owned job clicked the Category and Condition pickers and the four named choices, eight clicks total. It made zero field-write calls and ended with zero commits. The tray parked the job. The replay renderer used the capture's control attributes, menu rows, and picker read-backs. Its HTML hash differs from the saved C8 replay. [Capture receipts](evidence/f23/capture-live/walk.jsonl) · [Capture and replay hashes](evidence/f23/capture-live/summary.json)

## Windows setup

1. Read the bridge token in process and checked `/status` through `curl.exe`. The tray reported `f934796cb68e617a5e05f809428535aed749312a`.
2. Verified the Windows x64 Node 22.23.5 ZIP against Node's SHA-256 list, then unpacked it under `F:\anorha-fc`. Cloned the tray source from the existing build checkout at `f934796c`. Bundled fc from the campaign checkout and cloned it at `40422dde`. [Node SHA-256 list](https://nodejs.org/dist/v22.23.5/SHASUMS256.txt) · [Setup log](evidence/f23/setup.log)
3. Installed fc with `npm ci` and the tray source dependencies with pnpm 9.15.9 and the frozen lockfile. Put the npm cache, pnpm store, and Playwright Chromium under `F:\anorha-fc`. [Setup log](evidence/f23/setup.log)
4. Wrote a capture config for each replay. Used the two C6 item records with a different local fixture PNG for each. Put the CLI profile and its receipt files under `F:\anorha-fc` and used a random in-memory compiler token for each service launch. [Input hashes](evidence/f23/inputs-sha256.json)
5. Ran `scripts/serve-fc-learner.mts` from the tray source checkout with Node and `tsx`. Ran the installed CLI with the F22 handoff arguments and F-drive item paths. [CLI receipt](evidence/f23/fresh/cli.json)

```powershell
anorha platform learn facebook_marketplace --capability create_listing --certify-only --create-url https://www.facebook.com/marketplace/create/item --params F:/anorha-fc/shirt.json --verify-params F:/anorha-fc/boots.json --json
```

## What broke

- The Windows CLI stopped at `LEARN_PROCESS_START_UNAVAILABLE` because the lock asks `ps` for the process birth time. A local `ps.exe` helper reads the actual Windows process start time and preserves the lock check. [Initial receipt](evidence/f23/c8/learn-receipt.json) · [Helper source](evidence/f23/ps.cs)
- The pinned fc emitter reads Linux `/proc` files for its swap check and timers. The next two attempts stopped at `/proc/meminfo` and `/proc/loadavg`. A Node preload for the service provides Windows page-file counters to the swap check and marks the Linux load and I/O pressure metrics unavailable. Both source checkouts stayed clean. The failed compiler attempts reached model preflight, which stopped at the missing local credential before any provider call. [First compiler refusal](evidence/f23/c8-retry/learn-receipt.json) · [Second compiler refusal](evidence/f23/c8-windows/learn-receipt.json) · [Windows preload](evidence/f23/windows-procfs.mjs)
- The first capture acquired an owned tab at `/marketplace`. The driver ended that job and used the tray's parking route to bring the tab to the create form. The attempt ended with zero actions and zero commits. The retry captured the form. [First capture receipts](evidence/f23/capture/walk.jsonl) · [Retry receipts](evidence/f23/capture-live/walk.jsonl)

## Cleanup

Stopped the compiler after each run and verified that its port was closed, its isolated Chromium processes had exited, and the tray had no active agent session. Left `F:\anorha-fc` in place. The installed tray still reports `f934796c`. [Cleanup check](evidence/f23/cleanup.json)
