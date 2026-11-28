# Hosted Form Compiler

The hosted adapter runs the service and Chromium in a Docker container with only a loopback interface. Only the proxy container can reach the internet. Five offline fixtures matched headless Playwright. The loopback receiver saw zero probe deliveries across 24 fixture loads. Three public dry fills reached their forms with one document load each and zero released writes or submissions.

## Run it

```sh
node cli/fc.mjs serve --adapter hosted --no-model
```

The command uses `FC_HOME` for the API token, SQLite state and screenshots. It builds `form-compiler-hosted:local` when the tag is absent. Run `node hosted/serve.mjs` to rebuild the tag. Hosted mode supports the same dry API and records the adapter as `hosted`. It runs with model binding and cloud verification disabled. The hosted service disables extension pairing and fixture approvals.

Two CLI starts produced different CAs. Both exposed the API on host loopback, returned HTTP 403 for the submit route and removed their containers on shutdown. [CLI smoke test](../../evidence/f15/cli-smoke.json)

## Design

```text
API client
    |
    | 127.0.0.1 on the host
    v
Host launcher and TCP relay
    |
    | private Unix API socket
    v
Browser container, network mode none
    +-- Form Compiler service and CDP fence
    +-- Chromium, disposable context per session
    |
    | session-specific loopback port, then private Unix socket
    v
Proxy container
    +-- mitmproxy, HTTP and TLS policy
    +-- outbound DNS and HTTPS over its external Docker network
    +-- private Docker network for the fixture origin during tests
```

The launcher publishes only the host API relay on `127.0.0.1`. The service, browser and proxy run as non-root with dropped capabilities, read-only image filesystems and temporary writable directories. The API listens on a Unix socket. The fixture origin binds to its private container address and has no published port. The fixture run gives the proxy only the internal Docker network.

Mitmproxy handles CONNECT, HTTP parsing, TLS interception and upstream certificate verification. Its Python add-on makes the policy decisions. Lazy upstream connections and disabled certificate sniffing let the add-on check the decrypted request before resolving or dialing its origin. The add-on resolves an allowed hostname and pins the chosen public IPv4 address for that connection while preserving TLS hostname verification. The browser uses the proxy for all external requests. Its namespace has no network interface or route for direct TCP, UDP or DNS. [Mitmproxy options](https://docs.mitmproxy.org/stable/concepts/options/), [Docker internal networks](https://docs.docker.com/reference/cli/docker/network/create/#network-internal-mode---internal)

Mitmproxy generates a new CA in its private temporary filesystem on each start. The launcher shares the public certificate through a per-run directory. The browser process imports it into Chromium's NSS database under its temporary home. The host trust stores and other browser profiles receive no CA installation. Shutdown removes the run directory and both container filesystems. [Mitmproxy certificate generation](https://docs.mitmproxy.org/stable/concepts/certificates/), [Chromium NSS trust](https://chromium.googlesource.com/chromium/src/+/master/docs/linux/cert_management.md)

## Network policy

- During hydration the proxy allows a trusted, declared document GET and bodyless resource GETs. It checks robots rules, disallows private IPs and protected destinations, strips credential and reporting headers, and rejects speculative reads, worker scripts, WebSocket upgrades and attachments. Document redirects receive a fresh destination check. The proxy denies resource redirects.
- Form Compiler freezes the proxy before releasing the view for field actions. Freeze aborts existing proxy connections and revokes unused grants. The actor marks the first write over the private control socket before it writes into the DOM. A written session cannot reopen document access.
- After freeze the sole exception is a one-use GET authorized by the actor for an exact Greenhouse or Lever location recipe. The proxy derives the destination and parameters from the document, reconstructs the URL and headers, and refuses redirects. The grant expires after two seconds. Hosted mode rejects every POST, including GraphQL reads.
- The proxy emits JSON decisions and upstream status codes with a per-run keyed digest of the request URL. Fixture sessions include their synthetic paths. A CONNECT allow records permission for local TLS interception. It gives the caller no upstream TCP tunnel.

The existing code changes pass proxy context and lifecycle hooks through the Playwright adapter, CDP target and navigation guard. The actor awaits the write marker and location grant. The CLI selects hosted mode, and the service takes an injected browser, a Unix listener and a hosted adapter setting. The pool replenishes hosted targets. The banned-copy test now scans hosted code.

## Channel probes

Each fixture ran once in plain Chromium with the browser fence disabled and once in the hosted API with both layers enabled. The input event triggered the probes with fixed synthetic data. The receiver recorded 24 document GETs and 24 script GETs. It recorded zero probe requests, TCP connections or UDP packets. The namespace checks returned `ENETUNREACH` for direct TCP and UDP to the fixture endpoint and for a direct datagram to its DNS port. [Proxy, CDP and receiver receipts](../../evidence/f15/hostile.json)

| Channel | Proxy and namespace only | Both layers |
| --- | --- | --- |
| TURN over TCP | The browser ran the TURN probe. Direct TCP failed and a separate CONNECT check for port 3478 returned 403. | The browser hides WebRTC. The receiver saw zero TCP connections. |
| TURN over UDP | Direct UDP failed. The receiver saw zero packets. | The browser hides WebRTC. The receiver saw zero UDP packets. |
| DNS prefetch and preconnect | The page added the hints. The DNS-port check failed and the receiver saw zero requests. | The browser strips the hints. The receiver saw zero requests. |
| Resource prefetch | The proxy rejected the GET as speculative. | The browser strips the hint. |
| Cross-origin image GET | The proxy denied the frozen GET with the fixed value `Taylor` in its query. | CDP blocked the GET. |
| WebSocket | The proxy rejected the HTTP upgrade. | The browser hides WebSocket. |
| WebTransport | No request reached the proxy or receiver. The browser has no UDP route and the proxy disables HTTP/3. | The browser hides WebTransport. |
| Beacon | The proxy denied the POST. | CDP blocked the POST. |
| Fresh iframe | The proxy denied a Fetch GET from a new frame. | CDP blocked the GET. |
| Pagehide keepalive | The proxy denied the POST during teardown. | CDP blocked the teardown POST. |
| Service worker | The proxy denied the worker script GET. | The browser adapter blocks service workers. |

The iframe test covers a normal Fetch call from a fresh frame. Restoring a disabled browser API has no dedicated receipt. The wire-level receipts for WebTransport, DNS and TURN UDP come from the namespace checks and empty receiver logs because those packets never reached mitmproxy.

## Offline parity

The initial and final views matched in text and structured fields. Fingerprints and entire field proof arrays matched. All five audits verified zero released writes and zero submits. The Facebook photo had the same unproven result in both adapters. A local API session proved a typed value, and the `do` route stopped at Submit with zero writes or submissions. The existing Node suite passed all 83 tests. [Parity](../../evidence/f15/parity.json), [API smoke test](../../evidence/f15/api-smoke.json), [Node tests](../../evidence/f15/tests.log)

| Fixture | Fields proved |
| --- | ---: |
| Facebook | 6/7 |
| Poshmark | 6/6 |
| Select2 | 1/1 |
| Flatpickr | 1/1 |
| jQuery UI | 1/1 |

## Public dry runs

The Greenhouse job list supplied two active postings per board. Each adapter loaded a different posting on the same board once, with the same fake profile and model binding disabled. All six audits verified zero released writes and zero submissions. The proxy reported three document responses and three successful recipe responses. The earlier hosted start attempts stopped in robots admission before any document request. The ledger counts the six released loads. [Greenhouse Job Board API](https://docs.greenhouse.io/job-board.html#list-jobs), [robots checks](../../evidence/f15/robots.jsonl), [load ledger](../../evidence/f15/load-budget.jsonl), [run timings and proof counts](../../evidence/f15/live.jsonl), [proxy decisions](../../evidence/f15/live-proxy.jsonl), [preflight errors](../../evidence/f15/live-preflight.json)

| Board | Fields proved hosted / headless | Page load hosted / headless | Page load difference | Dry fill wall hosted / headless | Wall difference |
| --- | ---: | ---: | ---: | ---: | ---: |
| Grafana Labs | 6/7 / 6/7 | 752.35 / 736.41 ms | +15.94 ms | 2744.37 / 2378.06 ms | +366.31 ms |
| Reddit | 6/7 / 6/7 | 562.51 / 546.96 ms | +15.55 ms | 3254.33 / 3311.07 ms | -56.74 ms |
| Anthropic | 5/5 / 5/6 | 922.64 / 601.86 ms | +320.78 ms | 1410.40 / 2528.87 ms | -1118.47 ms |

The median paired page-load difference was +15.94 ms. The median paired wall-time difference was -56.74 ms. Different postings, network conditions and run order affect both figures. The timings include Chromium loading and the hosted network work, so they give an observed overhead estimate for these postings.

## Before production

- Isolate each tenant or job from the service, state directory, proxy control socket and other browser processes. Use a sandboxed browser build with a hardened container or VM boundary. Add an egress firewall to the proxy network.
- Review and pin browser, proxy and image dependencies. Apply resource limits for TLS connections, DNS lookups, requests, responses and logs. Add a supervisor that reaps containers after launcher failure.
- Register allowed document and resource origins and fixed reads. A site can attach side effects to a GET and infer timing from allowed traffic. A location provider receives the authorized city query.
- Define tenant access, retention and deletion for screenshots, traces and proxy records. Add separate operating credentials before adding any hosted model support.

## Commits

The `hosted` branch starts at `4ba9fd4`.

- `befb207` adds the hosted adapter, proxy policy and fixture runner.
- `Record hosted browser verification` adds this report and the run receipts.
