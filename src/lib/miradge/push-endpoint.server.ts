const EXACT_PUSH_HOSTS = new Set([
  "fcm.googleapis.com",
  "updates.push.services.mozilla.com",
  "push.services.mozilla.com",
]);

const PUSH_HOST_SUFFIXES = [
  ".push.apple.com",
  ".notify.windows.com",
];

/**
 * Browser PushSubscription endpoints are capability URLs. Never let a
 * user-controlled endpoint turn the MIRADGE server into an arbitrary HTTP client.
 */
export function isAllowedPushEndpoint(value: unknown): value is string {
  if (typeof value !== "string" || value.length < 1 || value.length > 4096) return false;

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }

  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    (url.port && url.port !== "443")
  ) {
    return false;
  }

  const hostname = url.hostname.toLowerCase();
  if (EXACT_PUSH_HOSTS.has(hostname)) return true;
  return PUSH_HOST_SUFFIXES.some((suffix) => hostname.endsWith(suffix) && hostname.length > suffix.length);
}
