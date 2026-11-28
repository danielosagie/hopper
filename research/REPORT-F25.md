# Windows learner portability

Build the next tray from `ebc45ed2dc4118a8281335bdfd28173cb10ade9d` on `feat/task-compiler-20261124`. The parent is `f934796cb68e617a5e05f809428535aed749312a`.

## Fixes

- The learn lock uses built-in PowerShell `Get-Process` on Windows and records the process start time in UTC with seven fractional digits. The string matches the format written by F23's helper. A live PID still blocks acquisition when its start time matches or cannot be read. Legacy locks also block acquisition. A dead process or a proven PID reuse frees the lock. Linux uses boot ID and process start ticks. macOS uses `ps` with the C locale and UTC. [PowerShell Get-Process](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.management/get-process?view=powershell-5.1)
- The fc patch reads RAM and supported load averages through Node's `os` module. Windows reports `loadavg` and `ioAvg10` as `unavailable` and reads swap from `Win32_PageFileUsage`. Linux keeps its swap and I/O pressure counters. macOS reads swap through `sysctl vm.swapusage`. A missing counter reports `unavailable` under its metric name. The swap gate waits while measured usage is above 90%. The emitter includes the result under `timing.swap`. [Node OS API](https://nodejs.org/api/os.html#osloadavg) · [Windows page-file counters](https://learn.microsoft.com/en-us/windows/win32/cimwin32prov/win32-pagefileusage) · [Apple sysctl source](https://raw.githubusercontent.com/apple-oss-distributions/system_cmds/main/sysctl/sysctl.c)

## Windows checks

Ran `cmd.exe /d` with portable Node `22.23.5` from `F:\anorha-fc` and `20.20.2` from `F:\atb`. The temporary packaged shim ran `platform learn --help` against the rebuilt bundle. A copy of that bundle with test exports exercised the actual lock functions. Both runtimes acquired a fresh lock, refused a matching live owner and a legacy owner, and replaced locks for a reused PID and an exited child process. PATH contained Windows system directories and `NODE_OPTIONS` was empty, so the checks ran without the F23 `ps.exe` helper or `windows-procfs.mjs`.

| Portable Node | Total RAM bytes | Free RAM bytes | Allocated page-file bytes | Free page-file bytes |
| --- | ---: | ---: | ---: | ---: |
| 22.23.5 | 34,241,449,984 | 2,530,234,368 | 40,802,189,312 | 33,701,232,640 |
| 20.20.2 | 34,241,449,984 | 2,083,057,664 | 40,802,189,312 | 33,715,912,704 |

The patched timing module returned `unavailable` for Windows load average and I/O pressure on each runtime. The Windows run covered CLI help, a temporary lock, and system metrics. It started no learn job or browser and used a temporary profile separate from the installed tray.

## Tests

| Check | Result |
| --- | --- |
| `npm run typecheck` | Passed |
| `npm run build:cli` | Passed |
| `tests/learn-journal.test.ts`, `tests/learn-fc.test.ts`, `tests/banned-copy.test.ts` | 10 passed |
| Spawned CLI lock regression in `tests/learn-round4.test.ts` | 1 passed against a local fixture |
| Fc `test/timing.test.mjs` | 4 passed from a clean checkout with the patch applied |
| Launcher pin check | Accepted the exact patch with LF or CRLF. Rejected an altered timing file and an unrelated tracked change. |

TypeScript and the test runs ran in sequence before the commit.

## Fc handoff

[F25-fc.patch](../../F25-fc.patch) applies to fc at `40422dde4746ea01798ddbff91f5ab5f0b43e6f2`. Apply it in that checkout with `git apply /home/daniel/CodeProjects/_campaign/form-compiler-2026-11-27/F25-fc.patch`. Leave `HEAD` at the pin for `scripts/serve-fc-learner.mts`. The launcher verifies both patched runtime files by SHA-256 and checks the rest of its existing pinned paths with Git. Patch application and verification used separate fc checkouts.
