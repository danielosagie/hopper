# Architecture

```text
Browser page
  |
  v
Observe DOM -> Compile view -> Bind fields -> Act on intents -> Prove read-back -> Cache mappings
       ^                          |                 |                  |
       |                          v                 v                  v
       |                       Local Qwen     Browser adapter        Run trace
       |                                      |- Headless CDP           |
       |                                      |- Extension CDP          |
       +--------------------------------------|- Hosted CDP             |
                                              '- Anorha task output     |
                                                                        v
SDK and integrations -> Loopback service -> SQLite and screenshots -> Dashboard
```

Each run starts with a guarded read. The compiler assigns IDs to controls and builds a stable form fingerprint. Rules, saved bindings and model proposals pass the same question and value checks. The actor dispatches typed field intents. Proof rereads the browser and records any question the supplied data could not answer or the browser could not prove.

Headless runs use disposable Chromium contexts. The extension uses an owned tab in a dedicated default-deny profile. Hosted mode keeps observation and browser actions inside a network-isolated container. The host service compiles the observations, binds fields and checks the returned proof. The browser command socket accepts typed operations. An independent TLS proxy enforces hydration reads and the post-hydration freeze. The Anorha integration emits a script and field map for the tray's own actor and proof.

The loopback service owns SQLite, the cache and the dashboard. Only registered loopback fixtures support approvals. See the [threat model](../THREAT-MODEL.md) for the browser limits.

The vision CLI uses the compiler's CDP DOM snapshot and compiled page labels in a fresh browser profile. A missing target can be grounded against a screenshot. A separate input dispatcher issues bounded CDP events, and verification reads the resulting text, URL or pixels. The vision profile blocks forms, writes, popups and unsolicited documents. The explicit navigation path checks destination policy and handles admitted redirects one hop at a time.

A map intent first tries to express the camera in the URL. A saved vision skill has a start URL, a viewport, typed actions, relative offsets from anchors and an expected check for each action. Replay tries DOM and OCR anchors before it asks a model to recover a point. Hopper retries an action after a failed check only when the screenshot stayed the same.
