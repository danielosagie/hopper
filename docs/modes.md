# Browser modes

## Headless

`hopper serve` starts disposable Chromium contexts. Use `--offline --no-model` to work through the bundled fixtures. Use live mode for public pages admitted by robots.txt and the browser policy. Contexts close when Hopper releases them.

## Attach a tab

Use the [Chromium extension](../extension/README.md) and choose **Pair for supervised tabs**. Compare the eight-digit code in the pairing tab with the service's code before approving. Sign in first. Click the gray Hopper toolbar icon on the tab you want to use. It turns green and the page shows **Hopper agent attached**.

Use `see` with the exact open URL and `adapter: "extension"`. Pass the returned session ID to `act`. The v1 SDK also supports dry `fill` with this adapter. Keep the browser in view while Hopper is attached. End a session with `close` or use the toolbar icon or page banner to detach the whole tab. Reload the page after detaching to restore ordinary browsing.

The example runs a signed-in fixture in a scratch Chromium profile on Linux. From the checkout, run `npm ci` and `npx playwright install chromium` first. With a display, the rehearsal clicks the Chromium toolbar icon using Python 3, X11 and libXtst. Without a display, scratch Chromium runs headlessly and the rehearsal calls the same extension attachment handler directly. The `--live URL` path uses a tab you have already attached and a running service.

For a dry file selection on an attached tab, place the file in `$HOPPER_HOME/approved-files` and pass its basename as the upload value. Set the directory to mode `0700` and the file to `0600`. Hopper reads up to 20 MiB and gives the browser a local file object. The browser can read that file when Hopper runs in WSL and Chrome runs on Windows.

```bash
node examples/attach-tab.mjs
```

## Dedicated profile

Create a separate Chromium profile. [Load the extension](../extension/README.md) and choose **Pair a dedicated profile**. Enter the allowed hosts. This mode is for unattended runs. The extension denies network requests across the profile by default and grants temporary hydration reads to its own tabs. Use **Browse** in the extension popup to sign in or open the dashboard, then turn it off before starting a run. Close working tabs before disabling or unloading the extension.

## Hosted

Run `hopper serve --adapter hosted` as a non-root user with Docker available. The service builds a local browser image if needed. The host owns the API, model configuration, cache, and traces. The browser container has loopback networking and uses a separate proxy to enforce egress. The service sends typed browser operations over a private Unix socket. See the [hosted boundaries](safety.md#a-site-designed-to-defeat-the-fence).

## Integration entry points

The [Scout mapper](../integrations/scout/index.mjs) converts candidate profiles and formats unanswered questions. Use `hopper emit-tray replay.html --item item.json` to emit `post.ts` and `post.json` for the Anorha tray's own actor and read-back. The [tray launcher](../integrations/tray/start-learner.mjs) starts a pinned learner, waits for the model and judge, and passes the port and token to the command it launches.
