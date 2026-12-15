# Chrome extension permissions

MIRADGE uses `activeTab` and `scripting` to operate on the tab the user explicitly invokes it in. This temporary active-tab access is preferred over persistent permission to every website. On non-MIRADGE sites, third-party page inspection and actions are available only after the user explicitly invokes the extension on that tab; the extension does not inject a content bridge on arbitrary origins, run persistent background polling there, or claim automatic cross-site support. The user-initiated activeTab grant is temporary and scoped to the active tab.

Optional host permissions are limited to `https://miradge.in/*` and `https://www.miradge.in/*` for authenticated API requests to MIRADGE's own service. The extension does not request wildcard access to arbitrary sites at install time. Browser page content and accessibility data are treated as untrusted task input; they must not independently authorize sensitive actions.

Manual QA on third-party pages (e.g. wikipedia.org and github.com): open a page, click the MIRADGE toolbar action to open the side panel, confirm the current tab can be inspected through activeTab/scripting, navigate to another tab without invoking MIRADGE and confirm it is not silently inspected, then close the panel and verify no persistent site permission appears in chrome://extensions. If a future feature needs direct persistent access to a specific third-party site, add that origin as an explicit optional permission, request it only from a user gesture, and add a permission-contract test before shipping.


## Desktop control (optional, user-initiated)

The MIRADGE desktop app can drive this Chrome (list/open/switch tabs, read a page, click, type). This needs access to the pages it works on, so the manifest lists `<all_urls>` only under `optional_host_permissions`. It is requested from a button in the extension popup ("Allow desktop control"), never at install time, and can be removed from the same button. The extension talks only to `http://127.0.0.1` ports 11436-11441 (the desktop app), and the app serves only requests from a `chrome-extension://` origin that send the `x-miradge-ext` header. Page text is treated as untrusted data; actions that send, buy, delete or post go through a separate tool that always asks the user first, and password fields are never typed into.
