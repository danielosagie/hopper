# Threat model

Form Compiler runs public forms with synthetic data and stops before submit. The local service, browser build, extension package, pairing screen, recipes and files under the paired fixture folder are trusted. The remote page, its dependencies and requests, and messages sent to the extension's debugger bridge cannot change the bridge's network rules. The local service itself receives the profile from its HTTP client. Someone who can read that process, its files, or its bearer token is outside the browser fence.

## Normal sites

| Behavior | Playwright | Extension |
| --- | --- | --- |
| Autosave, submission and file transfer | The request fence rejects writes. Native submits and commit clicks are guarded at document start. Synthetic files can be selected for proof. | The worker installs the same page guards and rejects writes during hydration. Before dispatching a DOM write or key event, it waits for Chrome to install a tab-wide declarative block. |
| Analytics, late hydration and option lookups | Once the page freezes, ordinary reads stop. After a field write, the GraphQL exception requires a named page recipe with an exact document, endpoint and input values derived from the entry URL. Lever and Greenhouse recipes admit one GET per actor-authorized picker query, with fixed metadata and no redirect. The provider receives the picker query. | Chrome blocks all tab-scoped network resource types once the page freezes. A picker that needs a network read after hydration stays unfilled. |
| Drafts and history | The browser uses disposable, isolated contexts. Page state inside the context disappears when it closes. | The extension bypasses service workers, uses memory-only storage shims for common draft APIs and strips Set-Cookie. Chrome can still record URLs in profile history. A site can change its own fragment or same-origin history. A disposable profile keeps that history separate. |
| Profile data in model calls | Binding prompts use field labels, keys and value types. The optional background verifier uses labels observed before writes. The managed model runs on a local socket. | The same service handles binding and verification. |

Local run traces, screenshots and proof contain the values used to review a run. Protect the state directory and its backups. The migration removes old pending plaintext jobs from the active SQLite database. Old backups and historical synthetic evidence retain their original contents.

## Approval fixtures

The integration tests enable two fixture routes on the service's own 127.0.0.1 listener. The service matches the origin, port and full page path against its in-process registry. The worker independently matches the fixture URLs against the paired service port. The public commit flag is a code constant with no HTTP, CLI or environment override.

The fixture tab stays frozen after dry proof. The approval token expires within 15 seconds. SQLite stores its hash and consumes it before any commit click. The service retains the browser for up to 60 seconds after it records the proposal. Restarting the service loses that browser session, and the token can no longer release a write.

The document-start guard checks the retained control and re-reads every fixture form value before the click. It captures the matching native submit event, prevents the default action, and checks the values again before returning the payload. The tab stays fenced through teardown. After the audit, one direct HTTP POST can carry the proven values to the registered handler. The fixture handler checks a private per-service header. The relay has no redirect or retry path.

## A site designed to defeat the fence

| Channel | Playwright | Extension | What would close the remaining risk |
| --- | --- | --- | --- |
| Timing, connection reuse and untrusted endpoints | An approved server sees connection timing and can lie about whether a query is read-only. The browser permits initialization reads for site compatibility. | A paired tab can load approved document hosts during hydration, under CDP. Before the first relayed write, DNR takes over for tab-scoped network requests. A request already released during hydration may still reach its origin. | Use a network sandbox with an independent proxy that admits fixed requests and strips credentials. Close sockets and finish hydration before allowing any data into the browser. |
| WebRTC, TURN, DNS and browser reports | Launch flags disable speculative DNS and non-proxied WebRTC UDP. The browser hides the channel constructors, blocks WebSockets and disables browser reporting features. A recovered WebRTC API can still use TURN over TCP. | The worker hides the same APIs and blocks WebSockets, WebTransport and tab-scoped CSP reports during hydration. It strips reporting and hint headers. Profile-level reporting, DNS and WebRTC transport can run outside tab-scoped HTTP interception. | Use a browser in a separate network namespace with DNS, UDP and TURN egress controlled independently of Chrome. |
| A fresh realm or renderer bypass | The document-start script and insertion hooks cover the tested paths. Custom-element callbacks can run during a native insertion, before a hook scans new frames. Streaming HTML, static hints and unlisted browser APIs can also change what the parser or renderer does. | The same hooks apply. DNR still blocks tab-scoped requests after a write, even if a script restores an API. | Keep untrusted scripts out of the process that receives data, or isolate the process and enforce the network boundary outside the renderer. |
| Shared browser state, local peers and extensions | A disposable profile prevents access to the user's existing extensions and tabs. Code in the same page or a same-origin frame can still read values in the DOM. | Other installed extensions with page access can read the DOM. A page can try cross-tab messages, storage APIs outside the shims, or extensions that relay messages. DNR is scoped to the working tab. | Use a dedicated profile with no other extensions or tabs and an independent process boundary. |
| Debugger detach, worker restart and extension update | The browser context closes with the service. The context uses no persistent user profile. | The frozen tab's DNR rule remains active when the debugger detaches and when only the worker restarts. The worker closes the tab on observed detach. On extension update or full Chrome restart, Chrome clears session rules. Startup re-applies the block to the owned tab before closing it. There can be a window before startup runs. | Move the network cutoff outside the extension. Chrome's persistent DNR rules cannot use tab IDs. An origin-wide rule would also block the user's ordinary tabs. [Chrome DNR rule lifetimes and tab scoping](https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest) |

The browser tests use disposable profiles and synthetic data. These controls let the team exercise normal public forms and verify zero writes at the HTTP boundary. Hostile-renderer containment requires the separate process and network controls above.

## Extension CDP commands

The worker installs its own scripts, target attachments and Fetch settings before navigation. A paired service cannot send generic JavaScript, register a document-start script, disable Fetch, or modify rules. Pairing saves exact document hostnames and the synthetic fixture folder. Reconnects must present the same folder.

| Commands | Use |
| --- | --- |
| Page.navigate | Open the first document on an approved host. The worker handles the internal move to about:blank during teardown. The hydration rule and the worker also check frame document destinations. |
| Page.enable, Runtime.enable, Runtime.runIfWaitingForDebugger | Report page readiness, track frame contexts and resume a child after its own fence is installed. |
| DOMSnapshot.captureSnapshot, DOM.resolveNode, DOMDebugger.getEventListeners | Describe form controls, resolve the observed nodes and distinguish native controls from controls with handlers. The worker batches node resolution with listener inspection or one allowlisted read or dispatch. |
| Page.createIsolatedWorld | Use browser-native DOM operations when checking and dispatching a field action. The worker pins the world name. |
| Runtime.evaluate | Run fixed read-only expressions for page readiness, the account and challenge gate, the current URL and the final audit. |
| Runtime.callFunctionOn | Run fixed functions for field dispatch, read-back, picker state and file proof. The worker installs the tab block before any write-capable function. |
| Input.dispatchKeyEvent | Open or close a picker with Arrow Down or Escape after the tab has been blocked. |
| DOM.setFileInputFiles | Select one of two fixture paths under the pinned folder after the tab has been blocked. Pair with a fixture directory whose files you control. |
| Runtime.releaseObject, Runtime.releaseObjectGroup | Release temporary handles used for snapshots and dispatch. |
| Page.getLayoutMetrics, Page.captureScreenshot | Record the viewport as local proof. The compiler captures the viewport in one command. |
| Fetch.continueRequest, Fetch.continueResponse, Fetch.fulfillRequest, Fetch.failRequest | Resolve requests that the worker has actually paused. The worker reconstructs allowed commands, strips response headers and only accepts fixture bodies for the entry document. A tab-wide DNR block prevents requests from reaching CDP. |
| Fixture action | Advance the first fixture step, capture a proposal or dispatch its approved control through the document-start guard. The worker checks the exact fixture page and its paired port before calling it with a per-tab secret. |
