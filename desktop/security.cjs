const TRUSTED_EXTERNAL_HOSTS = new Set(["miradge.in", "www.miradge.in"]);

function isTrustedExternalUrl(rawUrl) {
  try {
    const url = new URL(rawUrl);
    return url.protocol === "https:" &&
      TRUSTED_EXTERNAL_HOSTS.has(url.hostname.toLowerCase()) &&
      !url.username &&
      !url.password &&
      !url.port;
  } catch {
    return false;
  }
}

function isLocalDocumentNavigation(nextUrl, currentUrl) {
  try {
    const next = new URL(nextUrl);
    const current = new URL(currentUrl);
    return next.protocol === "file:" &&
      current.protocol === "file:" &&
      next.host === current.host &&
      next.pathname === current.pathname;
  } catch {
    return false;
  }
}

module.exports = { isTrustedExternalUrl, isLocalDocumentNavigation };
