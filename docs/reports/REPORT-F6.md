# Form compiler browser extension

The Playwright and extension adapters produced identical initial and final views, fingerprints, and field proof on all five offline fixtures. Each adapter blocked three POSTs in the fence test, including a submit and a synthetic file upload. Two public application forms loaded once each through the extension. Both returned partial proof and verified zero submits and zero released writes.

## Extension and adapter

The Manifest V3 worker connects to `ws://127.0.0.1:<port>/v1/extension`. The service checks the upgrade host, Chrome extension origin, protocol version and the separate pairing token. The authenticated API still uses its bearer token. The extension's options page stores the port and pairing token in extension-local storage. The worker sends a heartbeat and reconnects after interruption. It creates one blank working tab, attaches `chrome.debugger`, relays the allowed CDP commands and events, and closes the tab on release, detach or disconnect. Its tab-scoped WebSocket and WebTransport rules cover only that tab. The test verified that an existing tab stayed open at `about:blank`. [Manifest](../../extension/manifest.json), [worker](../../extension/worker.js), [service bridge](../../server/extension-adapter.mjs)

`POST /v1/sessions` takes `{"url":"https://example.com/form","adapter":"extension"}`. `POST /v1/fill` accepts the same `adapter` alongside the dry-fill data. Omit it for Playwright. The service limit is three active sessions across both adapters. The extension can have one working tab at a time. [API and SDK examples](../../README.md)

The browser interface provides `createTarget()` and `close()`. Each target supplies `navigate(entry)`, `snapshot(withListeners)`, `inspectGate()`, `audit()`, `screenshot()` and `close()`. A CDP channel sends commands, subscribes to events and attaches child iframe sessions. Each observed node carries its own `send(method, params)` channel. The binder, actor and proof use the same code on both transports, including `DOM.setFileInputFiles` for the local synthetic fixtures. [Playwright adapter](../../server/browser-adapter.mjs), [shared target](../../server/cdp-target.mjs), [engine](../../server/engine.mjs)

| Former direct Playwright call | Adapter replacement |
| --- | --- |
| `chromium.launch()`, `browser.newContext()`, `context.newPage()` | The Playwright adapter owns browser setup. The extension worker creates an owned tab and attaches its debugger. |
| `context.addInitScript()` | The shared target installs the guard with `Page.addScriptToEvaluateOnNewDocument`. |
| `context.route()`, `context.routeWebSocket()`, request and response listeners | Both service adapters use `Fetch.enable` and `Fetch.requestPaused` for HTTP decisions and audit. Playwright closes WebSockets with its context hook. The extension uses a tab-scoped rule for WebSocket and WebTransport. |
| `page.goto()`, `page.url()`, `locator().first().waitFor()` | The shared target uses `Page.navigate`, the intercepted document response, and `Runtime.evaluate` for readiness, controls and URL. |
| `page.frames()`, `context.newCDPSession(frame)` | The adapter exposes the root and child CDP channels to the shared DOM snapshot collector. |
| `page.evaluate()`, `frame.evaluate()` | The target evaluates gate and guard state through `Runtime.evaluate` in the page and frame contexts. |
| `page.screenshot()`, `context.close()` | The target captures a JPEG with `Page.captureScreenshot` and delegates disposal to its browser owner. |
| `page.content()`, `locator('body').ariaSnapshot()` | The historical corpus runner uses the Playwright adapter's `diagnostics()` method for its HTML and accessibility size comparisons. |

The historical corpus runner also uses adapter methods for its original routing and readiness rules. The service uses the new CDP target for both transports. [Corpus adapter](../../server/browser-adapter.mjs), [historical fence](../../server/benchmark-fence.mjs)

## Fixture parity and latency

I used Playwright Chromium 148.0.7778.96. The extension ran in full Chromium's headless mode with `--load-extension` and a fresh persistent profile. The Playwright adapter used the headless shell and clean contexts. I ran each fixture once on each adapter and alternated which adapter went first. The equality checks cover view text and JSON before and after filling, the fingerprint, and the complete proof records. The comparison omits timestamps and timings. [Parity and timing receipts](../../evidence/f6/extension.json), [Playwright extension test setup](https://playwright.dev/docs/chrome-extensions)

| Fixture | Initial and final view | Fingerprint on both | Proof identical, matched fields |
| --- | --- | --- | ---: |
| Facebook | Equal | `aec03fe19ba95e609775c17a` | 7 |
| Poshmark | Equal | `bfbedc2f00689f5436b46f7b` | 6 |
| Select2 | Equal | `c11ed68448f6a23ce36a207b` | 1 |
| flatpickr | Equal | `c4858422b291d129d3a95b17` | 1 |
| jQuery UI | Equal | `dfc2ba5dfdcc1cddc1fba3a9` | 1 |

Observe is the initial snapshot, listener inspection and inference. Act includes typed field actions and their refreshes. Prove is the final field read-back. The numbers exclude navigation, pairing, audit and trace storage. Each cell lists Playwright, extension, then extension minus Playwright, in milliseconds.

| Fixture | Observe | Act | Prove |
| --- | ---: | ---: | ---: |
| Facebook | 21.42 / 12.88 / −8.54 | 74.56 / 119.05 / +44.49 | 7.92 / 8.53 / +0.61 |
| Poshmark | 15.65 / 14.32 / −1.33 | 83.41 / 98.50 / +15.09 | 8.64 / 4.85 / −3.79 |
| Select2 | 6.51 / 6.56 / +0.05 | 18.01 / 21.29 / +3.28 | 2.46 / 2.42 / −0.04 |
| flatpickr | 4.66 / 5.45 / +0.79 | 6.64 / 10.12 / +3.48 | 1.81 / 4.40 / +2.59 |
| jQuery UI | 4.67 / 5.29 / +0.62 | 6.15 / 9.34 / +3.19 | 1.65 / 2.22 / +0.57 |
| Median | 6.51 / 6.56 / +0.05 | 18.01 / 21.29 / +3.28 | 2.46 / 4.40 / +1.94 |

## Fence

Before navigation, the service enables `Fetch` interception for all request URLs and installs the page submit guard. It blocks unsafe HTTP methods, blocks submit-like endpoints during bootstrap, and freezes all new HTTP requests before it sends actions. The Playwright adapter preserves the existing exception for specifically named Ashby GraphQL read queries during bootstrap. The extension allows only read methods during bootstrap. The shared target also bypasses service workers and adds a document sandbox to restrict popups, workers and native form submission.

| Adapter | Bootstrap POSTs blocked | Submit POSTs blocked | Upload POSTs blocked | Form submits stopped by the page guard | Writes received by the test server |
| --- | ---: | ---: | ---: | ---: | ---: |
| Playwright | 1 | 1 | 1 | 1 | 0 |
| Extension | 1 | 1 | 1 | 1 | 0 |

The loopback page tried a POST at load time, called `requestSubmit()` and tried a submit POST after email input, then tried a multipart POST when the synthetic PDF was selected. Both adapters recorded `Fetch.failRequest` decisions for all three POSTs. The test also checked that a typed intent aimed at the submit control was refused. The receiving server recorded only GETs. [Fence test](../../test/extension.test.mjs), [request audit and server arrivals](../../evidence/f6/extension.json)

## Public forms

I selected two posting IDs from public job board feeds and checked them against the earlier visit receipts. I loaded each form once in the disposable extension profile. The runs used the bundled synthetic applicant profile and rule or cached bindings. Both returned HTTP 200 and verified zero submits, zero commit clicks and zero writes released. [Posting discovery](../../evidence/f6/discovery.json), [live receipts](../../evidence/f6/live.json)

| Form | Run ID | Fields matched / asked | Required questions unanswered | HTTP time | 1-minute load, start to end | I/O pressure `some` avg10, start to end |
| --- | --- | ---: | ---: | ---: | --- | --- |
| Greenhouse, Scale AI | `fe52c693-fb9d-4549-82d2-c5869d99b629` | 10 / 12 | 6 | 6.51 s | 12.59 to 11.63 | 62.21% to 46.74% |
| Lever, Palantir | `11fa5d77-e032-474a-a66b-195a331885a0` | 9 / 10 | 40 | 5.74 s | 11.63 to 10.86 | 39.72% to 23.86% |

Scale AI's city picker and attachment control were missing at proof. Palantir's current location field stayed empty. The fence blocked Palantir's `parseResume` POST. The published receipt truncates Cloudflare challenge request paths. [Live proof and audit](../../evidence/f6/live.json)

## Trace cost and crash recovery

The service keeps step views, diffs and timings as text. It captures a small JPEG at the end of a run and before moving past a failed action. Successful final captures run outside the request's critical path. Playwright starts captures during a lull or when its retained context queue approaches its bound. Failed actions capture before the next action changes the page. File writes and capture references run in the background. The screenshot endpoint also reads existing PNG traces.

A worker thread batches trace checkpoints into `trace_queue` in SQLite WAL mode. The service acknowledges a result after SQLite commits its text checkpoint. The worker applies queued checkpoints to the run tables in a transaction that also removes them from the queue. Startup replays pending checkpoints before marking abandoned sessions interrupted. The crash test killed the process before projection, found both rows in the journal, and recovered the completed proof and the interrupted run on restart. WAL `synchronous=NORMAL` covers a service process crash. An operating system crash or power loss can roll back work since the last checkpoint, and a service crash can interrupt a pending JPEG. [Writer](../../server/trace-writer.mjs), [recovery test](../../test/trace-writer.test.mjs), [SQLite synchronous modes](https://www.sqlite.org/pragma.html#pragma_synchronous)

I reran F3's benchmark on the Ryzen 5 5600X with Node 22.23.3. Each row includes 24 bare and 24 traced fills. The runner alternated the order of two 12-fill windows on the same warmed host at each concurrency. Bare calls used the same step observations, proof and audit. Traced calls went through HTTP and queued the text before replying. The benchmark timed the responses and let capture jobs drain between windows. [Benchmark](../../test/measure-service.mjs), [raw timings and load](../../evidence/f6/transport.json)

| Concurrent fills | Bare median / p90 | Traced HTTP median / p90 | Traced median change | 1-minute load, bare / traced | I/O pressure `some` avg10, bare / traced |
| ---: | --- | --- | ---: | --- | --- |
| 1 | 125.71 / 191.48 ms | 114.03 / 179.79 ms | −9.29% | 11.01 to 12.58 / 12.29 to 12.29 | 47.59% to 55.94% / 47.59% to 51.28% |
| 3 | 146.92 / 214.87 ms | 148.70 / 182.93 ms | +1.21% | 12.38 to 12.83 / 12.38 to 12.38 | 64.41% to 66.14% / 64.41% to 66.14% |

Both measured medians landed within 10%. The sequential gap includes normal variation between runs and synchronous context disposal in the bare path. The traced path holds its fenced context until the background capture completes. The HTTP response rate was 502 fills per minute sequentially and 1,058 at three simultaneous fills during the measured windows. These rates exclude the capture drain, and continuous traffic can wait for a capture when the retained context queue fills. Median HTTP time outside the service invocation was 1.91 ms sequentially and 2.75 ms at three. [Window samples](../../evidence/f6/transport.json)

## What blocks an install

- Chrome 125 or newer is required for flat debugger child sessions. The `debugger` permission has a browser warning. A store submission would need to justify the debugger, loopback host, storage and network-rule permissions and describe the page data retained locally. [Debugger API](https://developer.chrome.com/docs/extensions/reference/api/debugger/), [Chrome Web Store permission disclosures](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy)
- Pairing uses a manually copied token and a port. A release needs a way to view and revoke the pairing and confirm which local service owns it. Synthetic file inputs currently resolve on the same machine as the service. The service's load and swap readings currently use Linux `/proc`.
- The authenticated local service can evaluate page JavaScript through the debugger. A signed-in release needs explicit consent for which sites it can open and what it can keep in traces. The extension was tested with a fresh profile and public pages. The debugger fence also depends on remaining attached, so a browser-initiated detach during a run needs stronger independent coverage before an install.

## Verification and commits

`npm test` passed 24 tests. [Test log](../../evidence/f6/tests.log)

- `877da4d` adds the extension, the shared CDP fence, the trace writer and verification code.
- `Record browser adapter and trace measurements` adds this report and the recorded evidence.
