# Form Compiler F11

The full suite passed 70 tests. Five offline fixtures matched across Playwright and the extension on the initial and final views, fingerprints and field proof. The loopback probe in each adapter blocked native form submission and file transfer. Three public dry goals through the fill engine proved 33 of 40 supplied values. Their audits recorded zero commit clicks, submissions and released writes. [Tests](../../evidence/f11/tests.log), [adapter parity and loopback audits](../../evidence/f11/parity.json), [public receipts](../../evidence/f11/live.jsonl)

## Findings

| Finding | Before | Fix and result | Test | What remains |
| --- | --- | --- | --- | --- |
| Profile values in verification prompts | The verifier sent the full DATA object to Claude CLI and queued the plaintext prompt in SQLite. | Binding prompts contain labels, keys and types. The verifier uses labels observed before writes and the queue drops older plaintext jobs at startup. Cloud verification has a server setting and a CLI switch. | Cloud bindings and the persisted verification prompt contain only profile keys and shapes. It checks the real queue and captures stdin from a local Claude CLI stand-in. | Old backups and checked-in synthetic benchmark receipts retain their original contents. Local trace and screenshot retention is separate. |
| GraphQL after typing | The parser admitted otherwise valid queries if a string or base64 detector found nothing. | A write closes GraphQL by default. A recipe pins the endpoint, named operation, parsed document and exact input values. The fence rebuilds the allowed body and headers. The older detector supplies one audit reason. | Post-write GraphQL uses the declared endpoint, document and exact page identifiers. The loopback probe keeps the existing typed-value denials and checks that a custom header does not reach the origin. | The Ashby selection is pinned. A vendor template change requires review. The three public runs used Greenhouse. |
| Detach and recovery | Three DNR resource types stayed blocked after debugger loss. Ordinary HTTP depended on CDP. | Chromium 148 blocked requests before either Fetch continuation or fulfillment could run. The worker opens with a block, uses CDP during hydration, and switches to an all-resource block before writing. It keeps the block through detach and tab removal. Startup re-applies it before closing any recovered tab. | A tab-wide DNR block prevents Fetch from both continuing and fulfilling the request. The extension probes check a GET after debugger loss and close a marked tab after a worker restart. | Chrome clears session rules on extension update and full browser restart. Tab-specific persistent rules are unavailable. Before recovery runs, the session rule can be absent. [Chrome rule lifetimes](https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest) |
| Extension command trust | The service could submit arbitrary evaluation source and advertise a fixture path on reconnect. The worker trusted the server's freeze message. | The worker owns startup scripts, recognizes fixed operations and installs the block before relaying the first write. Pairing pins exact document hosts and the fixture folder. The worker limits navigations and document redirects to those hosts. | The worker owns interception and refuses a file path outside the paired fixtures. The probe withholds the freeze message and checks the first input handler's GET, unapproved navigation and redirects, and arbitrary script rejection. | The allowlist supports the current dispatch and proof operations. Pair again to add an approved host or move the fixture folder. The command inventory is in the threat model. |
| Commit guard and isolated read-back | A window capture listener could run before the document guard. Some accessible labels went unread. The isolated world could not see the main world's click count. | The first click and submit listeners run on window in capture phase. The guard reads linked labels, image alt, SVG titles and CSS content and blocks ambiguous form-end icons. Field dispatch checks the main-world count after an isolated click. | Window capture stops labels and unnamed form-end icons before later window handlers. The actor sees a main-world capture denial after isolated dispatch. | A page can still disguise a commit control. The network fences guard the effects of site handlers. |
| Fresh realms and browser hints | Several DOM insertion APIs created frames before the existing scan. HTML setter strings could reach the live parser with hint links. | The hooks cover CharacterData, Range, setHTMLUnsafe, table setters and execCommand. They remove hint relations from HTML in an inert template before passing it to the live insertion. | Fresh frames are fenced through CharacterData, Range, HTML, table and editing insertions. The prior cross-adapter channel tests still pass. | Chrome still has channels outside tab HTTP, including DNS and TURN. The threat model covers remaining parser and renderer risks. |
| Location autocomplete | Fill and extension rules admitted lookups from a broad ATS family match. Greenhouse metadata could vary. | Headless adapters require an actual posting page recipe and a one-use top-frame grant for the exact picker query. The request uses fixed metadata and cannot follow a redirect. The frozen extension blocks all such reads. | Location recipes require the exact page, one actor query and fixed metadata. A frozen navigation releases only a single recorded top-frame picker lookup. | Headless lookup sends the city query. The extension leaves network-backed pickers unfilled after hydration. |
| Submit denial | Host validation ran before the submit denial. | The request handler returns HTTP 403 for the submit route before it checks Host, credentials, service state or body. | Submit returns 403 before checking Host, authentication or the body. | Every verb on the submit route gets the same denial. |
| Comma-separated CSP | The stripper only recognized a reporting directive at the start or after a semicolon. | It removes reporting directives from each comma-separated policy and preserves other directives. | Reporting directives are stripped in every comma-separated CSP policy. | Browser-level reports can exist outside the shared tab and are covered in the threat model. |
| Silent extension peer | The worker sent pings without enforcing a reply deadline. | The worker matches pongs to a nonce and closes the tab when the 4 s deadline expires. It sends a ping every 15 s. The browser test measured 4,003 ms after a deliberately unanswered ping. | The worker owns interception and refuses a file path outside the paired fixtures. Its silent peer holds the socket open and withholds pong. | A loss just after a valid pong can take one ping interval plus the reply deadline to detect. |

## Threat model summary

The Playwright adapter uses a disposable browser and admits only declared reads after typing. The extension runs in a shared browser, so it uses Chrome's tab-scoped DNR cutoff before a write. Those rules cover ordinary autosaves, analytics, draft requests and uploads. The threat model documents browser-level reports, WebRTC over TURN, parser and DNS behavior, other installed extensions and the update window. A dedicated profile and independent egress controls would close the corresponding gaps for work with real data. [Threat model and CDP command inventory](../../THREAT-MODEL.md)

## Public dry fills

The published job lists provided three URLs absent from the earlier load ledgers. Each URL used one document load and stopped at Apply. Each form made one successful declared location lookup. The receipts use synthetic profiles and include the remaining unmatched fields. [Greenhouse Job Board API](https://docs.greenhouse.io/job-board.html#list-jobs), [one-load ledger](../../evidence/f11/load-budget.jsonl), [robots checks](../../evidence/f11/robots.jsonl), [run receipts](../../evidence/f11/live.jsonl)

| Public form | Proved | Wall time | Start load |
| --- | ---: | ---: | ---: |
| Vercel | 10/12 | 3.677 s | 1.90 |
| Figma | 11/12 | 1.891 s | 1.82 |
| Discord | 12/16 | 5.164 s | 0.93 |

## Latency

The comparison uses the same five fixtures, six fills per fixture and adapter, and five listing goals with one warm model call each. Start load is the median one-minute load at the start of the samples. Start load was lower in F11. All three p90s stayed within the 10% regression budget. [F10 receipts](../../evidence/f10/timings-f10.jsonl), [F11 receipts](../../evidence/f11/timings-f11.jsonl)

| Operation | F10 median / p90 | F11 median / p90 | Median change | F10 / F11 start load |
| --- | ---: | ---: | ---: | ---: |
| Playwright fixture fill | 91.00 / 405.56 ms | 92.34 / 413.56 ms | +1.5% | 10.02 / 6.87 |
| Extension fixture fill | 165.63 / 2,318.29 ms | 146.32 / 2,283.57 ms | -11.7% | 9.45 / 5.35 |
| Listing goal, one warm model call | 671.09 / 679.73 ms | 651.44 / 657.07 ms | -2.9% | 7.61 / 4.35 |

The offline CLI demo completed and shut down in 4.28 s at a starting load of 0.71. Extract took 574.62 ms and one model call. Navigation took 104.22 ms, the two-step fill took 281.73 ms, and replay took 257.46 ms. The last three steps made zero model calls. Both fills stopped at the submit boundary and the second reused both form plans. [CLI receipt](../../evidence/f11/demo-cli.json)

## Commits

- 2417d03 implements the safety pass, threat model and regression tests.
- Record second safety-pass measurements adds this report and the run receipts.
