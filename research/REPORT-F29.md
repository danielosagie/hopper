# Windows fresh-capture certification

Zero of three runs certified. Each fresh capture opened `https://www.facebook.com/marketplace/create/item` and ended with zero commit clicks. The learner timed out before the installed CLI started in every run. Both C6 items went untested. Each row is one attempt.

| Run | Capture start URL check | Capture duration | Learner readiness | Capture start to receipt | Capture commit clicks | C6 shirt / boots |
| --- | --- | ---: | --- | --- | ---: | --- |
| 1 | Exact match after one tray navigation | 45.924 s | Timeout at 30.012 s in `emitterImport` | No receipt | 0 | Unrun / unrun |
| 2 | Exact match on the reused tab | 55.453 s | Timeout at 30.005 s in `judgeImport` | No receipt | 0 | Unrun / unrun |
| 3 | Exact match on the reused tab | 61.933 s | Timeout at 30.000 s in `judgeImport` | No receipt | 0 | Unrun / unrun |

Each capture trace shows one owned job, eight Category and Condition picker clicks, zero field writes, and a parked tab. The learner logs record `FC_LEARNER_STARTUP_TIMEOUT` for all three attempts. From capture start to confirmed learner shutdown, the runs took 92.004 s, 87.403 s, and 94.118 s. [Run 1 capture](evidence/f29/run-1/walk.jsonl), [run 1 startup error](evidence/f29/run-1/service.err), [run 2 capture](evidence/f29/run-2/walk.jsonl), [run 2 startup error](evidence/f29/run-2/service.err), [run 3 capture](evidence/f29/run-3/walk.jsonl), [run 3 startup error](evidence/f29/run-3/service.err)

The Windows F: drive had 19 queued disk requests during run 3 startup and two in a later sample. After the three runs, two startup-only probes on the same checkouts reached the listener in 2.293 s and 1.923 s. The import probes also completed with both Windows profile settings. The cause of the import stalls remains unconfirmed. The lane produced zero code commits and zero build SHAs. [Host sample during run 3](evidence/f29/windows-host-probe.json), [later host sample](evidence/f29/windows-host-after.json), [startup probes](evidence/f29/startup-probe.jsonl), [isolated profile imports](evidence/f29/import-isolated.log), [original profile imports](evidence/f29/import-original.log)

Windows source checkouts now point to fc `b959cca1fd705054fc8fad8ec47833eb559d2fa4` and tray `a506764f66d268c7bf5d04b251020243d86ee488`. The installed tray reported the same tray SHA. The final check found zero learner listeners and processes, zero isolated Chromium processes, and an idle tray session. [Source updates](evidence/f29/source-update.log), [installed tray status](evidence/f29/tray-status.json), [cleanup](evidence/f29/cleanup.json)
