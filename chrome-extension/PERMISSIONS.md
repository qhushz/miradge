# Chrome extension permissions

MIRADGE uses `activeTab` and `scripting` to operate only on the tab the user explicitly invokes it in. This temporary active-tab access is preferred over persistent permission to every website.

Optional host permissions are limited to `https://miradge.in/*` and `https://www.miradge.in/*` for authenticated API requests to MIRADGE's own service. The extension does not request wildcard access to arbitrary sites. Browser page content and accessibility data are treated as untrusted task input; they must not independently authorize sensitive actions.

When a future feature needs direct persistent access to a specific third-party site, add that origin as an explicit optional permission, request it only from a user gesture, and add a permission-contract test before shipping.
