// URL sanitiser for anything rendered from model output or user text.
// Blocks javascript:, vbscript:, file:, and non-media data: URLs (XSS vectors).

const SAFE_DATA = /^data:(image\/(png|jpe?g|gif|webp|svg\+xml)|audio\/(mpeg|mp3|wav|ogg|mp4)|video\/(mp4|webm));base64,/i;

export function safeMediaUrl(raw: string): string | null {
  const url = raw.trim();
  if (!url) return null;
  if (SAFE_DATA.test(url)) return url;
  if (/^(https?:)?\/\//i.test(url)) return url;
  if (url.startsWith("/") && !url.startsWith("//")) return url;
  return null;
}

export function safeLinkUrl(raw: string): string | null {
  const url = raw.trim();
  if (!url) return null;
  if (/^https?:\/\//i.test(url)) return url;
  if (url.startsWith("/") && !url.startsWith("//")) return url;
  if (/^mailto:[^\s<>"']+$/i.test(url)) return url;
  return null;
}
