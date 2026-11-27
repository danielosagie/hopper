# Form Compiler Chrome profile

Create a Chrome profile for Form Compiler alone and install this directory through Load unpacked on the Extensions page. Leave Developer mode on for this profile so Chromium can reload the unpacked extension. Pair the extension to the local Form Compiler service from its options page.

The extension blocks network requests across this profile by default. An active run temporarily permits hydration reads in its own tab. Before it fills a field, the extension removes that permission and seals the loaded document. Chrome may restore a tab after a crash. The profile block denies the restored form request, and the worker closes the marked tab on recovery.

To sign in, open the Form Compiler popup and turn on browse mode. Chrome then permits ordinary browsing across the profile. Turn browse mode off before starting a run. Turn it on again to open the local dashboard in this profile. Browse mode requires all working tabs to be closed, including tabs held for fixture approval. Reloading the extension or restarting Chrome turns browse mode off.

Close any working tabs before disabling the extension. Chrome removes the extension's network rules while it is disabled. The loaded form's Content Security Policy still blocks its subsequent network resource loads. A new top-level document or a browser channel outside the document policy requires an independent network boundary.
