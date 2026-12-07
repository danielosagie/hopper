# Hopper for Chromium

Start the local Hopper service. On the Chromium Extensions page, turn on Developer mode, choose Load unpacked, and select this directory. Pin Hopper to the toolbar. Leave Developer mode on so Chromium can reload the unpacked extension.

Open the Hopper popup and choose a mode. Use the default service port, 4747, or enter the printed port. The extension opens a pairing tab with an eight-digit code. Open the local service from that tab and approve only if the service shows the same code. Hopper reconnects with the saved pairing credential. Existing dedicated profiles keep their pairing.

## Attach mode

Choose **Pair for supervised tabs** in the popup. Sign in before attaching. Open the page you want Hopper to use, then click the gray Hopper icon. It turns green and the page shows **Hopper agent attached**. Use the exact page URL and `adapter: "extension"` in your Hopper request. You can attach one tab at a time.

Hopper blocks new browser requests in that tab from the time you attach. When a picker requests options after an edit, the local service can fetch bounded same-site JSON with a GET and no browser credentials. The run logs those GETs in its network audit. A run uses the loaded page and leaves it open when it finishes. Click the green icon or **Detach** in the page to revoke access. Reload the page to restore ordinary browsing. Reloading can discard unsaved edits.

Stay with the browser while Hopper is attached. Chrome can remove the tab's network rules on reload, update, disable, or restart. An already-loaded document keeps its Content Security Policy. Chrome can load a fresh document when it restores the tab. [Threat model](../docs/safety.md)

## Dedicated mode

Create a separate Chromium profile and choose **Pair a dedicated profile** in its Hopper popup. Enter the hosts Hopper may open. Use this mode for unattended runs.

Hopper blocks network requests across this profile by default. A run temporarily permits hydration reads in its own tab. Before it fills a field, Hopper removes that permission and seals the loaded document. After a crash, the profile block denies the restored form request and the extension closes the marked tab.

Turn on browse mode from the Hopper popup to sign in or open the local dashboard. Turn it off before starting a run. Browse mode requires all working tabs to be closed, including tabs held for fixture approval. Reloading the extension or restarting Chrome turns browse mode off.

Close working tabs before disabling the extension. Chrome removes the extension's network rules while it is disabled. The loaded form keeps its Content Security Policy. An independent network boundary is needed to cover fresh documents and browser channels outside that policy.
