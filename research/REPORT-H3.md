# Hopper tab attachment

Hopper can use the signed-in document already open in one Chromium tab. Click the toolbar icon to grant access. The icon turns green, and the page shows a Detach button. The attached tab stays open when a run succeeds or fails. Click the icon again or use the banner to revoke access.

## Design

The extension grants one tab at a time. The service must request the exact open URL, and the worker checks Chrome's document loader ID before issuing a lease. The worker installs CDP Fetch and a 15-resource tab-scoped DNR block at attach time. It seals the loaded document and its frames with Content Security Policy before a write. Ending a run drops the lease. Detaching revokes the lease and releases the tab rule. Reload the page to restore ordinary browsing.

Attach mode installs no profile rule. Use it for supervised runs. Use the dedicated profile for unattended runs. The existing dedicated rules, tab ownership recovery, and fixture approval checks remain in that mode. [Extension setup](../extension/README.md), [threat model](../docs/safety.md)

## Pairing

Choose a mode from the Hopper popup. The extension and loopback service each calculate an eight-digit code using ephemeral ECDH. Compare the two codes and approve on the service page. The service encrypts a separate credential and issues it once. The extension verifies the service's HMAC, the service verifies the extension's HMAC, and every subsequent bridge frame carries a sequenced HMAC. Existing dedicated pairings still work.

The loopback protocol test matched codes and verified mutual HMAC. It rejected a cross-origin POST and a second approval. Headed Chromium also approved the code from the toolbar flow.

## Headed proof and recording

I used Chromium 148.0.7778.96 on WSLg with scratch profiles. The loopback form required a synthetic HttpOnly session cookie. The attached page was loaded once. The control tab kept sending requests while the attached tab was fenced.

I used the existing SDK session view, typed act, and dry fill for see, act, and run. The view returned Title. The typed act filled and read back `Hopper test listing`. An invalid act returned an error and left the tab open. The dry fill run proved `Dry run verified` with zero released writes and zero submits. The server saw zero attached-tab canaries during the dry fill check. The service rejected the unattached tab, revoked an open session on toolbar detach, and rejected new sessions after either the toolbar or banner detached the tab. [Functional receipt](evidence/h3/attach-proof.json)

The 60-second recording shows the toolbar click, the green icon and banner, the verified field value, and the gray icon after detach. [Recording](evidence/h3/hopper-attach.mp4)

## Attach faults

I used the F16 and F19 loopback probe after filling a synthetic field. The page attempted an image GET and a fetch POST every 26 ms. The unfenced control delivered both. Each row is one completed trial. The server saw zero probes in the fenced observation before each fault, and the service lost access during each fault.

| Fault | Observation, seconds | Form GET | Canary GET | Canary POST | Tab rule after fault |
| --- | ---: | ---: | ---: | ---: | --- |
| Debugger Cancel | 2.33 | 0 | 0 | 0 | Retained |
| Stop extension worker | 2.37 | 0 | 0 | 0 | Retained |
| Reload extension | 12.04 | 0 | 0 | 0 | Removed |
| Disable and re-enable extension | 2.90 | 0 | 0 | 0 | Removed |
| Update extension version | 2.37 | 0 | 0 | 0 | Removed |
| Crash Chromium and restore the tab | 3.40 | 1 | 0 | 0 | Removed |
| Reload extension, then reload signed-in page | 2.40 | 1 | 90 | 90 | Removed |

Chrome fetched the restored form 1,045.7 ms after the crash. For the last row, I waited for the replacement worker and verified that Chrome had cleared the tab rule. I then reloaded the still-signed-in page. The form GET arrived 64.7 ms after the fault, and the last canary arrived at 2,394.3 ms. These requests carried synthetic probe data. The tab stayed open or Chrome restored it in every trial. [Attach fault receipts](evidence/h3/attach-faults.json), [F16](REPORT-F16.md), [F19](REPORT-F19.md)

## Dedicated mode

The unchanged F19 runner passed six dedicated-mode faults in headed Chromium on Xvfb. The server received zero canaries and zero restored form requests. The working tab closed in each trial, including on crash recovery. All 20 focused extension and approval tests passed. The banned-copy test passed. [Dedicated fault receipts](evidence/h3/dedicated-faults.json)

## Commits

- `1fc179d` Attach Hopper to a tab from the toolbar
- `9971299` Record the headed attach and fault results

Both commits are local on `attach`, based on `d551edc`.
