# Form compiler in tray learning

## Design

The founder's create learn tries fc when `ANORHA_FC_PORT` is set. The local service takes the pack, entry form and two mapped listings. It emits `post.ts` and `post.json` from a saved capture, then runs the C7 strict writer on both listings in isolated Chromium. The tray runs its existing two-item dry certification on the result. If fc cannot produce a certified candidate, Sol receives the compiler receipt and any draft. The tray uses its existing refusal rules for an uncertain write or a failed session. The learning receipt records the script author, compiler time, offline and live certification, and the dry session's commit counts.

The service pins fc at `40422dde4746ea01798ddbff91f5ab5f0b43e6f2`. It binds to loopback and reads only captures configured by the operator. A matching capture is required, including for Facebook's signed-in form. Fc uses the F16 deterministic emitter and makes zero model calls. Poshmark's custom controls take the Sol path. The learning command selects and probes Sol credentials only if a Sol operation runs when the compiler is configured.

The tray adds a loopback client and uses its installed writer for live certification. Runtime packaging adds zero fc dependencies to the tray. The pinned fc source directories total 573 KB on this host. The fc Node dependencies occupy 48 MB, and the Linux Playwright Chromium headless shell occupies 295 MB. The service starts once per operator launch and starts isolated browsers on demand. The Windows follow-up uses the installed CLI's `--certify-only` flag. Facebook's identity-aware writer owns posting.

F16 emitted a conditional More details click. In the captured form both items' category selections expose SKU. The strict judge first verifies both runs and detects the unexercised branch. The service removes that one emitted block and judges both items again. Live certification checks branch coverage.

## Files

- `src/platforms/learn-fc.ts` defines the loopback request, response and receipt.
- `src/platforms/learn-prove.ts` tries the compiler, certifies its candidate, and passes failures to Sol.
- `src/platforms/learn-once.ts` defers model setup, runs certification-only jobs and records session teardown.
- `src/agent/agent-run.ts` passes the compiler receipt to Sol.
- `src/agent/agent-session.ts` keeps Facebook founder proof on the entry page.
- `scripts/serve-fc-learner.mts` runs the pinned emitter and strict judge.
- `scripts/fc-strict-replay.ts` calls the tray's strict writer with C7's owned Chromium fixture.
- `src/commands/registry.ts` adds the flag and `docs/CLI.md` records it.
- `tests/learn-fc.test.ts` exercises compiler success, fallback and receipts. `package.json` adds it to the learn suite.
- `tests/helpers/pack-script-fixture.ts` accepts the service's isolated Chromium launcher.

## Tests

| Check | Result | Wall time |
| --- | --- | ---: |
| `tsc --noEmit --pretty false` | Passed | 100.30 s |
| Compiler learning, C7 Chromium, mapping, CLI docs and copy | 18 passed | 11.56 s |
| Poshmark founder learn and cleanup on a local fixture | 1 passed | 41.23 s |

TypeScript and the test runs ran serially. The broader run also exposed eight failures in the low-disk, crash-receipt and cleanup tests. The same eight failed on the untouched base `85122a76`. The passing Poshmark cleanup regression used fixture-only writes. [TypeScript](evidence/f22/tsc-final.time) · [Focused tests](evidence/f22/tests-final.log) · [Poshmark regression](evidence/f22/learn-regression.log) · [Broader run](evidence/f22/tests.log) · [Base comparison](evidence/f22/baseline-tests.log)

## Offline proof

| Run | Fc compile | Fc strict check | Final certification | Learn wall time | Fields per item | Commit clicks per item |
| --- | ---: | ---: | ---: | ---: | --- | --- |
| C8 Facebook saved form and both C6 items | 0.716 s | 10.246 s | 5.012 s | 16.017 s | 7/7, 7/7 | 0, 0 |
| Tray Poshmark replay | 0.240 s | No candidate emitted | 8.984 s | 10.729 s | 8/8, 8/8 | 0, 0 |

The Facebook compiler and tray replay passed both items on the C8 fixture. Both stops were at Next, with `submitted`, `commitReserved` and `helperMayHaveSubmitted` all false. The 10.246 s strict check includes both initial runs and both runs after removing the unused disclosure. The service took 1.507 s to start on this host. The final certification used the same strict writer behind a local bridge in the replay driver. [Clock](evidence/f22/facebook_marketplace/clock.json) · [Receipt](evidence/f22/facebook_marketplace/learn-receipt.json) · [Per-item proof](evidence/f22/facebook_marketplace/strict-judge.json) · [Driver](evidence/f22/offline.mts)

On Poshmark the emitter reported `No unique read-back selector for title`. The learn passed that receipt to the Sol operation and invoked model preflight once. The offline driver supplied the repository's Sol fixture draft, so this run made zero provider calls. The production writer route and Connect client matched all eight fields per item in Chromium. Both runs stopped at List This Item and the fixture recorded zero listings. An earlier attempt to reuse C2's apparel draft reached the strict judge's refusal of the Show details link before SKU. The passing electronics fixture exercises a different form path. [Clock](evidence/f22/poshmark_com/clock.json) · [Sol context](evidence/f22/poshmark_com/sol-failure-context.json) · [Per-item proof](evidence/f22/poshmark_com/strict-judge.json) · [Driver](evidence/f22/poshmark.mts) · [C2 draft refusal](evidence/f22/offline-poshmark-names.log)

C8 spent 38.50 s on Sol authoring and 7.44 s certifying both items offline. Its 147.10 s pipeline also included fresh form capture, Windows dry runs and a driver correction. F22 starts with the saved capture, uses zero model calls for Facebook, and ends at offline proof. The clock files record load and I/O pressure for each F22 run. [C8 timing](../../../task-compiler-2026-11-24/REPORT-C8.md#fresh-pipeline-timing)

## Windows handoff

Use Node 22, the tray source checkout at the install SHA, and an fc checkout at the pinned SHA. The service runs from the tray source checkout with its existing dependencies. Install the pinned fc checkout's dependencies and Playwright Chromium in that checkout. Supply absolute Windows paths in the capture config and item files.

```json
{
  "facebook_marketplace": {
    "entryUrl": "https://www.facebook.com/marketplace/create/item",
    "html": "C:/anorha-fc/c8-replay.html"
  }
}
```

Copy the C8 replay to the configured path. Copy the two C6 item values into separate JSON files and add `photoPaths` with a different Windows-local fixture photo path on each item. [C8 replay](../../../task-compiler-2026-11-24/c8-evidence/pipeline/replay.html) · [C6 items](../../../task-compiler-2026-11-24/c6-evidence/items.json)

Set `ANORHA_FC_ROOT` to the pinned fc checkout, `ANORHA_FC_FIXTURES` to the config path, `ANORHA_FC_PORT` to an unused port, and `ANORHA_FC_TOKEN` to a random shared token. Start the service from the tray checkout. Use the same port and token for the installed CLI.

```powershell
node --import tsx scripts/serve-fc-learner.mts
```

Verify that the Windows tray's `/status` reports the install SHA, then run the installed CLI in the founder shell with the paired browser.

```powershell
anorha platform learn facebook_marketplace --capability create_listing --certify-only --create-url https://www.facebook.com/marketplace/create/item --params C:/anorha-fc/shirt.json --verify-params C:/anorha-fc/boots.json --json
```

The expected receipt is `certified` with `scriptAuthor: "fc"`, `modelCalls: 0`, two seven-field matches, `commit: "Next"`, and `commits: 0` on each item. The follow-up can read the two session traces and owned-tab teardown to verify the live outcome. The Facebook pack has no seller-listings snapshot declaration for this proof. The dry writer and session receipts establish the commit count.

## Commit

Install `f934796cb68e617a5e05f809428535aed749312a`, Try the form compiler before Sol in tray learning. This is the local commit on `feat/task-compiler-20261124`. The branch worktree is clean. The Windows install and live dry runs belong to the orchestrator follow-up. [Install SHA](../../F22.tray-sha)
