# Form Compiler F12

Playwright and the Chrome extension each committed one synthetic listing and one synthetic application to the service's 127.0.0.1 fixtures. Each dry run released zero writes. Each commit released exactly one POST with the proved values. The median traced fill stayed above the F8 budget on both adapters. [Approval receipts](../../evidence/f12/approvals.json), [timing receipts](../../evidence/f12/timings-f12.jsonl)

## Approval flow

A dry run returns a proposal when it stops at a commit control and has a screenshot. It records the run ID, page URL, fingerprint, control role and label, locator, and structural key. The proof hash includes the requested and observed values. On the registered fixtures, the proof covers every form value, including hidden first-step fields and the optional blank SKU.

The fixture session stays frozen for up to 60 seconds. The approval endpoint issues one token per proposal, valid for 15 seconds or until the session expires, whichever comes first. SQLite stores the token hash. The commit endpoint consumes the token before it asks the browser to recheck the URL, fingerprint, control, and values. Concurrent callers using the same token race on one SQLite update.

The document-start guard clicks the retained control once, captures its native submit event, and checks the values again. It prevents the default submit. The service waits for the fenced browser teardown and audit. It then sends one direct POST to the registered fixture endpoint and records the response. That request uses the same 127.0.0.1 listener and port as the service. The relay has no redirect or retry. The normal service starts with fixtures disabled, and the non-loopback flag has no HTTP, CLI, or environment override. [Approval API](../../server/approvals.mjs), [fixture server](../../server/approval-fixtures.mjs), [browser guard](../../extension/fixture-policy.js), [threat model](../../THREAT-MODEL.md)

### Example requests and responses

The examples show selected response fields and use illustrative IDs and tokens. Each request to an approval API carries the local service bearer token.

```http
POST /v1/fill
Authorization: Bearer SERVICE_TOKEN
Content-Type: application/json

{"url":"http://127.0.0.1:4747/fixtures/approval/listing","mode":"dry","data":{"title":"Fixture shirt","description":"Synthetic listing","price":35}}

HTTP/1.1 200 OK
{
  "status":"passed",
  "runId":"11111111-1111-4111-8111-111111111111",
  "proposal":{
    "id":"11111111-1111-4111-8111-111111111111",
    "runId":"11111111-1111-4111-8111-111111111111",
    "url":"http://127.0.0.1:4747/fixtures/approval/listing",
    "fingerprint":"24a94bc9c5031b3522189c4bf676e14a9b331ffc1600be0c9ce6e7f8dc3f04b8",
    "control":{"role":"button","label":"Publish listing","locator":"#fixture-commit","structuralKey":[["body",1],["main",0],["form",0],["section",1],["button",3]]},
    "proofHash":"931374cef2fa399be32ece80d7ad4bd35b194495aa2c2fdfcd0a4016fe7e14d0",
    "screenshot":"/v1/runs/11111111-1111-4111-8111-111111111111/screenshots/10"
  }
}
```

```http
POST /v1/do
Authorization: Bearer SERVICE_TOKEN
Content-Type: application/json

{"url":"http://127.0.0.1:4747/fixtures/approval/application","goal":"Fill this job application and stop before submit.","data":{"first":"Taylor","last":"Fixture","email":"applicant@example.test","website":"https://example.test/"},"stopAt":"submit","adapter":"extension"}

HTTP/1.1 200 OK
{
  "status":"passed",
  "runId":"22222222-2222-4222-8222-222222222222",
  "stop":{"url":"http://127.0.0.1:4747/fixtures/approval/application","step":2,"label":"Submit application","verified":true},
  "proposal":{"id":"22222222-2222-4222-8222-222222222222","control":{"role":"button","label":"Submit application","locator":"#fixture-commit"}}
}
```

The application response also returns the same proposal fields shown in the listing example. Use its proposal ID with the same approval and commit endpoints.

```http
POST /v1/approvals
Authorization: Bearer SERVICE_TOKEN
Content-Type: application/json

{"proposalId":"11111111-1111-4111-8111-111111111111"}

HTTP/1.1 201 Created
{"proposalId":"11111111-1111-4111-8111-111111111111","issuedAt":"2026-11-27T19:00:00.000Z","expiresAt":"2026-11-27T19:00:15.000Z","ttlMs":15000,"token":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"}
```

```http
POST /v1/commit
Authorization: Bearer SERVICE_TOKEN
Content-Type: application/json

{"token":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"}

HTTP/1.1 200 OK
{
  "runId":"11111111-1111-4111-8111-111111111111",
  "status":"committed",
  "browser":{"verified":true,"approvedClicks":1,"approvedSubmits":1,"writesReleased":0},
  "network":{"method":"POST","url":"http://127.0.0.1:4747/fixtures/approval/listing/publish","status":204,"outcome":"confirmed"}
}

HTTP/1.1 409 Conflict
{"error":{"code":"approval_used","message":"The approval token has already been used."}}
```

The last response comes from repeating the commit request. The run detail shows the proposal, approval time and expiry, each commit result, and the recorded network outcome. The approval token stays out of the trace. [Dashboard](../../dashboard/dashboard.mjs), [integration tests](../../test/f12-approval.test.mjs)

## End-to-end results

| Adapter | Fixture | Dry entry point | Field proof | Writes before approval | Writes after commit |
| --- | --- | --- | --- | ---: | ---: |
| Playwright | Listing | `/v1/fill` | Title, description, price and blank SKU | 0 | 1, HTTP 204 |
| Playwright | Application | `/v1/do` | First name, last name, email and portfolio URL | 0 | 1, HTTP 204 |
| Chrome extension | Listing | `/v1/fill` | Title, description, price and blank SKU | 0 | 1, HTTP 204 |
| Chrome extension | Application | `/v1/do` | First name, last name, email and portfolio URL | 0 | 1, HTTP 204 |

The extension paired with a disposable Chrome 148.0.7778.96 profile. The worker kept its all-resource DNR block installed while the tab was frozen and through removal. In each run the browser audit recorded one approved click, one captured native submit, and zero released tab writes. During the full test suite, the listing and application rechecks and clicks took 69.66 ms and 224.50 ms. Their teardown audits took 19.11 ms and 53.63 ms. The fixture server received exactly the values in the receipt. The integration test opened the application run in the dashboard and verified that the committed result and replay refusal appeared together. [Browser and server receipts](../../evidence/f12/approvals.json), [adapter parity and fence probes](../../evidence/f12/parity.json)

## Refusals

| Case | Result | Writes |
| --- | --- | ---: |
| Required description missing in the dry listing | Dry run returned `needs` and no proposal | 0 |
| Unknown proposal | HTTP 404, `proposal_not_found` | 0 |
| Second approval for the same proposal | HTTP 409, `approval_exists` | 0 |
| Two concurrent commit calls with the same token | One call committed, the other returned HTTP 409 with `approval_used` | 1 total |
| Expired token | HTTP 410, `approval_expired`, after the test's 400 ms lifetime elapsed | 0 |
| Unknown token | HTTP 404, `invalid_approval` | 0 |
| Public fixture URL or a different 127.0.0.1 port | HTTP 403, `commit_loopback_only` | 0 |
| Script changed a hidden first-step value or an unasked SKU after approval | HTTP 409, `field_changed`, before any approved click | 0 |
| Script moved the button or swapped it for a clone | HTTP 409, `control_moved` | 0 |
| Script changed the page heading | HTTP 409, `page_changed` | 0 |
| The approved click handler changed a value | HTTP 409, `field_changed`. The audit counted one approved click and zero approved submits. | 0 |
| Direct POST to the fixture without the relay secret | HTTP 403 | 0 |
| `/v1/submit` with a malformed body | HTTP 403 | 0 |

The full suite passed 74 tests. The earlier F9 and F11 safety tests passed without changes. Five offline fixture forms matched across the adapters on initial and final views, fingerprints, and field proof. The existing live loopback probe blocked native submit and synthetic upload on both adapters. [Test log](../../evidence/f12/tests.log), [parity receipt](../../evidence/f12/parity.json)

## Latency

The benchmark replayed the same five offline fixtures six times per adapter and revision. Each adapter proved 90 fields across 30 fills. The same Facebook photo remained unproved because the site supplied no selection UI. Every benchmark fill reported a verified dry audit and zero writes. F11 is `dbdbee3` with timing observers applied. F12 includes the transport changes. Start load is the median of the one-minute host load in the receipt. The raw receipts also include I/O pressure. [F8 receipts](../../evidence/f10/timings-f8.jsonl), [F11 profile](../../evidence/f12/timings-f11-profile.jsonl), [F12 profile](../../evidence/f12/timings-f12.jsonl), [benchmark](../../test/measure-f10.mjs), [F11 profiler patch](../../evidence/f12/f11-profiler.patch)

F10 recorded medians of 91.00 ms for Playwright and 165.62 ms for the extension at median start loads of 10.02 and 9.45. [F10 receipts](../../evidence/f10/timings-f10.jsonl)

| Adapter | F8 median / p90 | F11 median / p90 | F12 median / p90 | 10% median ceiling | F12 over F8 | Start load F8 / F11 / F12 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Playwright | 56.86 / 392.66 ms | 94.61 / 413.71 ms | 89.12 / 397.33 ms | 62.55 ms | 56.7% | 0.45 / 1.22 / 3.15 |
| Extension | 86.88 / 2,225.46 ms | 155.79 / 2,318.34 ms | 140.12 / 1,275.00 ms | 95.57 ms | 61.3% | 0.46 / 1.55 / 3.19 |

Times below are medians in milliseconds. Overlapping command durations measure time in flight. The loopback request and response rows use six separate reads per adapter and revision against a real synthetic HTTP origin.

| Operation | Playwright F11 / F12 | Extension F11 / F12 |
| --- | ---: | ---: |
| Create the isolated world | 1.44 / 1.57 | 2.20 / 2.38 |
| Isolated dispatch checks and actions, three calls per median run | 5.51 / 6.28 | 8.47 / 10.05 |
| Install document-start guard and browser policy | 3.77 / 4.08 | 3.25 / 3.75 |
| Check the installed guard and page gate | 0.98 / 0.95 | 1.28 / 1.31 |
| Fulfill the intercepted offline document | 0.76 / 0.80 | 1.61 / 1.65 |
| Continue a loopback request | 0.60 / 0.59 | 2.92 / 2.36 |
| Filter and continue a loopback response | 0.47 / 0.47 | 2.11 / 2.62 |
| Seal the extension tab with DNR |  | 1.15 / 1.46 |
| Read final guard counters | 1.00 / 1.23 | 1.60 / 1.78 |
| Audit through fenced teardown | 10.87 / 11.62 | 19.11 / 18.62 |
| Capture the final JPEG | 32.50 / 20.25 | 38.38 / 28.61 |
| Open and attach the extension tab |  | 20.69 / 19.68 |
| Service-to-browser commands or extension round trips per fill | 51 / 49 | 49 / 29 |

Both adapters reuse the isolated world until its context ends. F12 sends one screenshot command and includes the URL in the readiness check. The extension worker batches node resolution with listener inspection or the allowlisted field operation, and it checks that the tab reached about:blank inside one request. The F12 extension isolated-dispatch time includes node resolution within the same round trip. F11 recorded node resolution separately. The number of isolated dispatch calls stayed the same.

F12 exceeded the ceilings by 26.57 ms in Playwright and 44.55 ms in the extension. Across individual runs, the final screenshot and teardown audit together took a median of 33.99 ms in Playwright and 47.45 ms in the extension. F8 audited before teardown in 0.60 ms and 0.79 ms and returned while screenshot and disposal could still be running. F12 keeps the final screenshot and waits for the guarded teardown audit before returning a traced fill. [F8 timings](../../evidence/f10/timings-f8.jsonl), [F12 timings](../../evidence/f12/timings-f12.jsonl)

To reproduce the F11 profile, apply the profiler patch with `git apply --unidiff-zero` to a checkout of `dbdbee3` with the same dependencies installed. Run the benchmark with `FC_BROWSER_PROFILE=1` and pass the revision label, checkout path and `fixtures` as arguments. Use `fence` as the third argument for the loopback request and response timings.

## Commits

- `51e38cc` binds fixture commits to single-use approvals and batches browser commands.
- `Record approval and browser latency measurements` adds this report and its receipts.
