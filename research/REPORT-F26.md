# Portable compiler metrics and tray pin

The fc commit is `82b040567c1eb4f3a5fc1a1dc2fd72cf0f6c8e42` on `master`.

The tray commit is `d38b00af13b9a6a58b7d9b715735e5bb2bf74ab3` on `feat/task-compiler-20261124`.

## Changes

- Fc reads RAM and supported load averages through Node's `os` module. It reads swap through Windows page-file counters, macOS `sysctl vm.swapusage`, or Linux `/proc/meminfo`. Missing counters report `unavailable` under their metric names. The tray emitter includes the swap measurement in `timing.swap`. [Node OS API](https://nodejs.org/api/os.html#osloadavg) · [Windows page-file counters](https://learn.microsoft.com/en-us/windows/win32/cimwin32prov/win32-pagefileusage) · [Apple sysctl source](https://raw.githubusercontent.com/apple-oss-distributions/system_cmds/main/sysctl/sysctl.c)
- F24's scheduler still pauses above 90% swap use and limits work to one slot at 50% swap use or a one-minute load of 6. It applies each threshold when its counter is available. With neither counter available, it uses the configured concurrency.
- Linux I/O pressure, process memory, and route diagnostics report `unavailable` where those counters are absent. The service benchmark uses the shared swap reader. GPU diagnostics try the native `nvidia-smi` path before the WSL fallback. The model recovery benchmark tracks the child PID through Node's process handle.
- The tray learner points to the new fc commit. Its Git check now covers both metrics files with the other pinned runtime paths.

## Checks

| Check | Result |
| --- | --- |
| Fc full suite, `node --test --test-concurrency=1 test/*.test.mjs` | 113 passed |
| Tray `npm run typecheck` | Passed |
| Tray `learn-journal.test.ts` | 5 passed |
| Tray `learn-fc.test.ts` | 4 passed |
| Tray `banned-copy.test.ts` | 1 passed |
| Tray spawned CLI PID lock regression in `learn-round4.test.ts` | 1 passed |
| Loopback learner startup | Accepted the clean pin, rejected the parent commit and edits to either metrics file, and returned HTTP 403 for an unauthenticated request |

The fc suite simulated Windows and macOS on Linux. The tray checks ran one at a time. The browser tests used isolated Chromium and local fixtures. Both commits are local.
