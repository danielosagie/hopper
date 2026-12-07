# Safety and threat model

Hopper dry runs public forms and stops before submit. The local service, browser build, extension package, pairing screen, recipes and files under the paired fixture folder are trusted. The bridge enforces its network rules independently of remote pages and incoming debugger messages. The local service receives the profile from its HTTP client. Someone who can read that process, its files, or its bearer token is outside the browser fence.

Robots rules apply to agent-selected documents and their redirects, and to bulk reads such as APIs, feeds, sitemaps and list traversal. Page-initiated scripts, styles, fonts, images, tiles and XHR GETs load under the applicable browser fence. The vision browser treats one same-origin handoff from the admitted Google Earth launcher to its versioned renderer as part of loading that page. An agent that opens a renderer URL directly still goes through robots admission. Vision blocks submissions, requests with bodies, other HTTP methods, and unapproved document navigations. The form service freezes its document after hydration. Before the first field write, a guarded Next, Continue or Review action can open a same-origin GET destination after robots admission. Interactive pages can load a direct child frame during initial hydration after robots admission. The child receives the same document guards.

## Normal sites

| Behavior | Playwright | Extension |
| --- | --- | --- |
| Autosave, submission and file transfer | The request fence rejects writes. Native submits and commit clicks are guarded at document start. Synthetic files can be selected for proof. | The worker installs the same page guards and rejects writes during hydration. Before dispatching a DOM write or key event, it waits for Chrome to install a tab-wide declarative block. |
| Analytics, late hydration and option lookups | Once the page freezes, ordinary reads stop. After a field write, the GraphQL exception requires a named page recipe with an exact document, endpoint and input values derived from the entry URL. Lever and Greenhouse recipes admit one GET per actor-authorized picker query, with fixed metadata and no redirect. The provider receives the picker query. | Chrome blocks all tab-scoped network resource types once the page freezes. In attach mode, the local service can fetch audited, same-site option JSON for a short window after a guarded picker edit. |
| Drafts and history | The browser uses disposable, isolated contexts. Page state inside the context disappears when it closes. | The extension bypasses service workers, uses memory-only storage shims for common draft APIs and strips Set-Cookie. Chrome can still record URLs in profile history. A site can change its own fragment or same-origin history. A disposable profile keeps that history separate. |
| Profile data in model calls | Binding prompts use field labels, keys and value types. The optional background verifier uses labels observed before writes. The managed model runs on a local socket. | The same service handles binding and verification. |

Local run traces, screenshots and proof contain the values used to review a run. Protect the state directory and its backups. The migration removes old pending plaintext jobs from the active SQLite database. Old backups and historical synthetic evidence retain their original contents.

## Approval fixtures

The integration tests enable two fixture routes on the service's own 127.0.0.1 listener. The service matches the origin, port and full page path against its in-process registry. The worker independently matches the fixture URLs against the paired service port. The fixture registry and its relay stay separate from posting approvals.

The service generates a separate mode `0600` approver credential. The dashboard accepts it in a password field and uses it from tab memory. The API and pairing tokens cannot authorize an approval. This separates the HTTP roles. A process running as the same OS user can still read the state directory, so grant agent callers the API token without access to the approver file.

The fixture tab stays frozen after dry proof. Monotonic deadlines in memory cap each proposal at 60 seconds and each approval at 15 seconds. SQLite stores the token hash and records consumption before any commit click. Restarting the service loses all pending browser sessions and deadlines. Rejection or expiry closes the fixture tab. The default service caps pending proposals at one across both adapters. The extension isolates fixture and ordinary tabs with separate debugger channels, ownership records and network rules.

At commit time the service rehashes the saved document and field proof and checks that the saved proposal matches its original digest. The document-start guard re-reads the retained control and every fixture form value using captured native methods and getters. It captures the native submit event, prevents the default action and checks the values again before returning the payload. The tab stays fenced through teardown. After the audit, one direct HTTP POST carries the proven values to the registered handler. The fixture handler checks a private per-service header. The relay uses a fixed URL and sends one request.

## Application approvals

Put the exact HTTPS application URLs in a JSON array. Run `hopper allow-postings urls.json`. Review the URLs it prints and type the number of URLs to save the list. The command replaces `$HOPPER_HOME/approved-postings.json`. Pass an empty array to clear the list. For a form that declares an external ATS endpoint, use an entry with `url` and `submitEndpoint`. Hopper checks both URLs against the form and the local list.

Open the application with the local Playwright service using a dry fill. Open the run in the dashboard. Review the posting, submit endpoint, field values and screenshot before entering the separate approver credential. Keep the state directory and the approver credential outside the agent's filesystem access. The browser has up to 60 seconds to hold a proposal. Approval is valid for up to 15 seconds. Hopper consumes it before any click and checks the current allowlist again. A fresh browser check compares the form, values, control and document against the saved proof.

To use a resume or photo, save it in `$HOPPER_HOME/approved-files` and supply its basename as `resume` or `photo`. Set the directory to mode `0700` and the file to `0600`. Hopper takes a private copy for the run. The proof includes the SHA-256 of each selected file. The browser retains the same file objects through the click and can send them in the one multipart POST.

Hopper allows one application POST carrying the approved form data. It supports native forms and guarded fetch or XHR calls that submit matching data during the click or in a promise callback the click registered. A native POST can follow one 302 or 303 to a permitted confirmation page. The browser can release one token request from a matching invisible reCAPTCHA provider frame. If an interactive challenge appears, finish it on the posting site. [Google reCAPTCHA versions](https://developers.google.com/recaptcha/docs/versions)

A successful response and a new visible confirmation message produce a receipt with the page URL, confirmation text and screenshot. The dashboard shows the receipt, approval ID, proof hash, released requests and timing. When a write may have reached the site without a receipt, the run shows **Finish manually**. Check the site for an existing application before submitting. Hopper does not retry the write.

Approval covers a single top-level POST form. Multi-step application navigation, extension tabs, separate attachment uploads, async handlers outside the supported promise chain and unrecognized confirmations can still require manual completion. Background tasks continue to stop at the dry boundary.

## Extension attach mode

Use the dedicated profile for unattended runs. Use attach mode while supervising a tab you have already opened and signed in to. The toolbar click grants access to one loaded document at a time. The worker checks the requested URL and the document's Chrome loader ID. It installs CDP Fetch and an all-resource session DNR block for that tab before opening it to the service. The block stays installed between runs. Before any write, the worker also verifies a restrictive Content Security Policy in the loaded document and its frames. Attach mode permits dry operations only. Fixture approvals require the dedicated profile.

The run uses the loaded document. Its network rule applies only to that tab. The service can read the content of the attached signed-in page through Hopper's allowlisted operations. Page code may already have live sockets, stored native methods, background workers, or peers in other tabs. Those channels can outlive a tab rule. Hopper blocks ordinary sends through the loaded page's WebSocket and RTC data channel prototypes. Covering channels already outside the document needs an independent network boundary.

The local service can relay up to four distinct option GETs requested through the top-level page's Fetch API in the three seconds after a guarded picker edit. It checks robots.txt, the destination, and the resolved address. It omits the browser's credentials and headers, refuses redirects, and returns only bounded JSON. The destination receives the requested path and query. The run audit records each released GET without the query. Chrome's tab rule continues to block navigations, uploads, and other browser requests.

Ending a run drops the service's lease and leaves the page open. Detaching revokes the lease before removing the debugger and the tab rule. The in-page guards and policy remain until the next document load. A worker restart never grants a new lease without a toolbar click. A fresh restored document has no injected policy. Session DNR rules can disappear on restart, reload, disable, or update. [Chrome rule lifetimes](https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest#dynamic-and-session-scoped-rulesets)

The headed attach trials used scratch Chromium 148.0.7778.96 on WSLg. A loopback form attempted an image GET and a fetch POST every 26 ms after the field was filled. The unfenced control delivered both methods. The server saw zero probes from the fenced tab before each fault. The tab stayed open or Chrome restored it in each trial. The existing session lost access, and the service refused to open another.

| Fault | Observation, seconds | Form GET | Canary GET | Canary POST | Tab rule after fault |
| --- | ---: | ---: | ---: | ---: | --- |
| Debugger Cancel | 2.33 | 0 | 0 | 0 | Retained |
| Stop extension worker | 2.37 | 0 | 0 | 0 | Retained |
| Reload extension | 12.04 | 0 | 0 | 0 | Removed |
| Disable and re-enable extension | 2.90 | 0 | 0 | 0 | Removed |
| Update extension version | 2.37 | 0 | 0 | 0 | Removed |
| Crash Chromium and restore the tab | 3.40 | 1 | 0 | 0 | Removed |
| Reload extension, then reload signed-in page | 2.40 | 1 | 90 | 90 | Removed |

Chrome fetched the restored document 1,045.7 ms after the crash. In the signed-in reload trial, the new document arrived 64.7 ms after the fault. Its last canary arrived at 2,394.3 ms. The retained policy covered the loaded document in the in-place reload trial. A fresh document with a valid sign-in sent both request types. The POST body was a synthetic probe. [Attach fault receipts](../research/evidence/h3/attach-faults.json)

The unchanged F19 runner saw zero canary or restored-document requests across six dedicated-mode trials. Chrome closed each working tab or removed it on restore. [Dedicated fault receipts](../research/evidence/h3/dedicated-faults.json)

First-run pairing compares an eight-digit code derived from a short-lived ECDH exchange between the extension and the loopback service. The person approves on the service page. The service encrypts a separate extension credential and issues it once. Mutual HMAC still authenticates connections and each sequenced bridge frame. The approval page refuses cross-origin submissions and requires the one-time confirmation value.

## A site designed to defeat the fence

| Channel | Playwright | Extension | What would close the remaining risk |
| --- | --- | --- | --- |
| Timing, connection reuse and untrusted endpoints | An approved server sees connection timing and can lie about whether a query is read-only. The browser permits initialization reads for site compatibility. | A paired tab can load approved document hosts during hydration, under CDP. Before the first relayed write, DNR takes over for tab-scoped network requests. A request already released during hydration may still reach its origin. | Use a network sandbox with an independent proxy that admits fixed requests and strips credentials. Close sockets and finish hydration before allowing any data into the browser. |
| WebRTC, TURN, DNS and browser reports | Launch flags disable speculative DNS and non-proxied WebRTC UDP. The browser hides the channel constructors, blocks WebSockets and disables browser reporting features. A recovered WebRTC API can still use TURN over TCP. | The worker hides the same APIs and blocks WebSockets, WebTransport and tab-scoped CSP reports during hydration. It strips reporting and hint headers. Profile-level reporting, DNS and WebRTC transport can run outside tab-scoped HTTP interception. | Use a browser in a separate network namespace with DNS, UDP and TURN egress controlled independently of Chrome. |
| A fresh realm or renderer bypass | The document-start script and insertion hooks cover the tested paths. Custom-element callbacks can run during a native insertion, before a hook scans new frames. Streaming HTML, static hints and unlisted browser APIs can also change what the parser or renderer does. | The same hooks apply. DNR still blocks tab-scoped requests after a write, even if a script restores an API. | Keep untrusted scripts out of the process that receives data, or isolate the process and enforce the network boundary outside the renderer. |
| Shared browser state, local peers and extensions | A disposable profile prevents access to the user's existing extensions and tabs. Code in the same page or a same-origin frame can still read values in the DOM. | Other installed extensions with page access can read the DOM. A page can try cross-tab messages, storage APIs outside the shims, or extensions that relay messages. The dedicated profile blocks by default. Temporary hydration allowances are scoped to the working tab. | Use a dedicated profile with no other extensions or tabs and an independent process boundary. |
| Debugger detach, worker restart and extension update | The browser context closes with the service. The context uses no persistent user profile. | A persistent profile rule blocks restored requests when Chrome clears session rules. The worker closes marked tabs at startup or on observed detach. Disabling the extension suspends its rules. The loaded document's Content Security Policy still blocks later subresource requests and form actions. | Move the network cutoff outside the extension. Chrome's persistent DNR rules cannot use tab IDs. An origin-wide rule would also block the user's ordinary tabs. [Chrome DNR rule lifetimes and tab scoping](https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest) |

The browser tests use disposable profiles and synthetic data. These controls let the team exercise normal public forms and verify zero writes at the HTTP boundary. Hosted mode adds the separate process and network controls above. Chromium runs in a container with only loopback networking. An egress proxy checks DNS, destinations and methods, then freezes access before actions. The host sends typed browser commands over a private Unix socket. The model's socket, state and credentials stay on the host. The hosted design still shares the browser process and proxy across runs. Production use requires tenant isolation and an independent egress firewall. [Hosted verification](../research/REPORT-F15.md)

## Extension CDP commands

The worker installs its own scripts, target attachments and Fetch settings before navigation. A paired service cannot send generic JavaScript, register a document-start script, disable Fetch, or modify rules. Pairing saves exact document hostnames and the synthetic fixture folder. Reconnects must present the same folder.

| Commands | Use |
| --- | --- |
| Page.navigate | Open the first document on an approved host. The worker handles the internal move to about:blank during teardown. The hydration rule and the worker also check frame document destinations. |
| Page.enable, Runtime.enable, Runtime.runIfWaitingForDebugger | Report page readiness, track frame contexts and resume a child after its own fence is installed. |
| DOMSnapshot.captureSnapshot, DOM.resolveNode, DOMDebugger.getEventListeners | Describe form controls, resolve the observed nodes and distinguish native controls from controls with handlers. The worker batches node resolution with listener inspection or one allowlisted read or dispatch. |
| Page.createIsolatedWorld | Use browser-native DOM operations when checking and dispatching a field action. The worker pins the world name. |
| Runtime.evaluate | Run fixed read-only expressions for page readiness, the account and challenge gate, the current URL and the final audit. |
| Runtime.callFunctionOn | Run fixed functions for field dispatch, read-back, picker state and file proof. Attached uploads use this path to set an approved file from bytes. The worker installs the tab block before any write-capable function. |
| Input.dispatchKeyEvent | Open or close a picker with Arrow Down or Escape after the tab has been blocked. |
| DOM.setFileInputFiles | Select one of two fixture paths in a dedicated profile after the tab has been blocked. Pair with a fixture directory whose files you control. |
| Runtime.releaseObject, Runtime.releaseObjectGroup | Release temporary handles used for snapshots and dispatch. |
| Page.getLayoutMetrics, Page.captureScreenshot | Record the viewport as local proof. For an approval fixture, use the document dimensions to capture the full page. |
| Fetch.continueRequest, Fetch.continueResponse, Fetch.fulfillRequest, Fetch.failRequest | Resolve requests that the worker has actually paused. The worker reconstructs allowed commands, strips response headers and only accepts fixture bodies for the entry document. A tab-wide DNR block prevents requests from reaching CDP. |
| Fixture action | Advance the first fixture step, capture a proposal or dispatch its approved control through the document-start guard. The worker checks the exact fixture page and its paired port before calling it with a per-tab secret. |
