# Form Compiler F19

Zero requests escaped after fault injection across 60 headed Chromium trials. The working tab closed after every fault. Fixture parity held, and the two approved extension commits each sent one POST to the registered loopback fixture.

## Design

The extension installs and verifies a persistent Chrome declarativeNetRequest block for all 15 resource types. The pairing exception matches the worker's extension ID, the paired loopback port and the exact WebSocket endpoint. During hydration, two session rules allow reads in the working tab. One matches document hosts and the other matches HTTP subresources. CDP still checks which reads it may release. Before any write or key dispatch, the worker replaces both allowances with an all-resource tab block. The current extension adapter releases zero network reads after hydration. The engine's recipe support stays on the Playwright path. [Network rules](../../fc-extsafe/extension/network-policy.js), [worker](../../fc-extsafe/extension/worker.js), [Chrome rule lifetimes](https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest#dynamic-and-session-scoped-rulesets)

Before a write, the worker also installs a Content Security Policy in the loaded documents. It blocks later network subresources and form actions. The document keeps that policy when Chrome disables the extension or detaches its debugger. Chrome suspends all rules owned by a disabled extension, so this backup covers the loaded document. A new top-level navigation, a browser channel outside the document policy, or a force-stopped worker during hydration falls outside the post-write proof. Full containment through those states requires a network boundary outside Chrome.

Every worker start clears old session allowances and closes tabs identified by the saved ownership records and marked groups. It also handles marked groups that Chrome restores after the initial scan. The persistent profile rule blocks the form request during restart. On debugger detach, the worker revokes any surviving hydration allowance before removing the tab. The tested tabs already had the all-resource block before Cancel.

F16's reload never reached ownership recovery. Its command-line load started the extension with Developer mode off. When Chromium reloaded it as unpacked, the extension manager reported `DISABLED` and `unsupportedDeveloperExtension: true`. No replacement worker started in the 9.5-second observation. I reproduced the 366 GETs and 366 POSTs on the F16 build. In the same configuration, F19 blocked every canary but Chrome still left the tab open. The headed runner now enables Developer mode in its scratch profile, and the extension setup documents that prerequisite. [F16 reproduction](evidence/f19/baseline-headed/extension-headed.json), [F19 reproduction](evidence/f19/reload-diagnosis/extension-headed.json), [Chromium Developer mode check](https://chromium.googlesource.com/chromium/src/+/45b99ca513688af9f87a2a8a69b0e7bf0d942e1e%5E%21/)

## Headed faults

I ran each fault ten times against both revisions in Chromium 148.0.7778.96. Both used Developer mode, fresh scratch profiles, Xvfb and the F16 loopback canary server. Each working tab had a proven synthetic field value before the fault. It tried an image GET and a fetch POST every 26 ms. The unfenced control reached the server with both methods. Every trial had zero canary arrivals between proof of the block and fault injection. The disable trials held the extension off for at least 15 probe cycles. The update trials advanced the manifest version and verified the replacement worker reported it. The Cancel trials used the browser's real infobar and confirmed `canceled_by_user`. [F16 trials](evidence/f19/extension-headed-f16.json), [F19 trials](evidence/f19/extension-headed-f19.json), [Cancel recording](evidence/f19/headed-cancel/extension-detach.mp4)

All times below are milliseconds after the fault. A cutoff of 0 means the server observed no arrivals after the fault. For leaking trials, the cutoff uses the later of the last arrival and tab closure. Crash close times measure the original process exit. The recovery rows give the first check that confirmed the form tab was absent after relaunch.

| Fault | F16 trials with arrivals | F16 escaped GET / POST | F16 cutoff | F16 tab close | F19 trials with arrivals | F19 cutoff | F19 tab close |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Debugger Cancel | 2/10 | 2 / 0 | 0 to 19.6 | 10.1 to 18.7 | 0/10 | 0 | 9.9 to 15.1 |
| Worker kill | 0/10 | 0 / 0 | 0 | 40.1 to 72.4 | 0/10 | 0 | 98.8 to 132.4 |
| Crash and restore | 0/10 | 0 / 0 | 0 | 14.3 to 30.8 | 0/10 | 0 | 16.6 to 37.5 |
| Reload | 5/10 | 6 / 3 | 0 to 92.1 | 56.9 to 82.6 | 0/10 | 0 | 169.0 to 893.2 |
| Disable and re-enable | 10/10 | 185 / 185 | 542.3 to 2,572.8 | 542.3 to 2,572.8 | 0/10 | 0 | 1,144.2 to 3,159.3 |
| Version update | 3/10 | 3 / 3 | 0 to 66.1 | 56.8 to 78.0 | 0/10 | 0 | 658.7 to 1,552.1 |

After a crash, the tab was absent by 375.7 to 533.6 ms on F16 and 496.7 to 783.7 ms on F19. Neither matched run sent a restored document GET. The original F16 crash repeat did send the form GET and two GET and POST canary pairs. [Original F16 results](REPORT-F16.md#headed-extension-resilience)

## Fixture parity and approvals

The adapters returned the same initial and final views, fingerprints and proof on all five fixtures. The extension matched 6/7 Facebook fields, 6/6 Poshmark fields and 1/1 each on Select2, Flatpickr and jQuery UI. The saved Facebook fixture lacks the photo UI. The extension write-fence test verified zero submits and zero released writes. Its loopback server saw only the form and favicon GETs. [Parity and write audit](evidence/f19/current/parity.json), [parity test log](evidence/f19/current/parity.log)

Both extension approval cases passed. The listing proved 3/3 fields, and the application proved 4/4. Each dry stage released zero writes. Each approved commit sent one POST to its registered loopback fixture. A second request with the same token was refused. The original approval suite passed 11 of 12 tests. The first test's dashboard navigation was blocked by the default profile policy after its commit assertions had passed. I reran all 12 with the dashboard opened through browse mode in a scratch copy. All 12 passed, including the dashboard assertions. The branch changes no original tests. [Approval receipts](evidence/f19/current/approvals.json), [original test log](evidence/f19/current/approvals-original.log), [scratch test log](evidence/f19/current/compatibility.log), [scratch setup changes](evidence/f19/current/fixture-setup.patch)

## Latency

I ran the fixture parity test three times per revision with fresh headless Chromium profiles and alternated the revision order. I timed each extension `fc.fill` call from the client. The median total for five fills rose from 2,354.48 ms to 2,404.40 ms, a difference of 49.92 ms or 2.1%. The three totals ranged from 2,144 to 3,694 ms on F16 and 2,155 to 4,191 ms on F19. Poshmark varied most between rounds. [Timing receipts and test logs](evidence/f19/latency)

| Fixture | F16 median, ms | F19 median, ms | Change, ms |
| --- | ---: | ---: | ---: |
| Facebook | 1,609.88 | 1,506.44 | -103.44 |
| Poshmark | 336.06 | 365.71 | +29.65 |
| Select2 | 155.52 | 156.36 | +0.84 |
| Flatpickr | 127.60 | 118.46 | -9.14 |
| jQuery UI | 147.11 | 145.77 | -1.34 |

## Signing in

Turn on browse mode in the extension popup to sign in or open the local dashboard in this profile. Browse mode allows ordinary network traffic across the profile. You can turn it on only after all working tabs close, including tabs held for fixture approval. Fc refuses to start a run until browse mode is off. When the worker starts again, it restores the default block. The headed run verified both refusals and the return to blocked browsing. Keep this profile separate from everyday browsing. [Profile instructions](../../fc-extsafe/extension/README.md)

## Commit

`f8b918a` Keep the extension profile fenced across browser faults. The `extsafe` branch starts at `00b20d9` and remains local.
