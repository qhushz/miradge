const ALLOWED_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"]);
export const MAX_WIKIMEDIA_THUMBNAIL_BYTES = 5 * 1024 * 1024;

export function normalizeWikimediaThumbnailUrl(raw: string): string | null {
  if (!raw || raw.length > 2048) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.hostname !== "upload.wikimedia.org" || url.port ||
        url.username || url.password || !url.pathname.startsWith("/wikipedia/commons/thumb/")) return null;
    url.hash = "";
    return url.toString();
  } catch { return null; }
}

export async function fetchWikimediaThumbnail(rawUrl: string, fetcher: typeof fetch = fetch): Promise<{ body: ArrayBuffer; contentType: string } | null> {
  let target = normalizeWikimediaThumbnailUrl(rawUrl);
  if (!target) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      const response = await fetcher(target, {
        signal: controller.signal,
        redirect: "manual",
        headers: { Accept: "image/avif,image/webp,image/png,image/jpeg,image/gif", "User-Agent": "MIRADGE/1.0 (https://miradge.in)" },
      });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get("location");
        if (!location) return null;
        const redirected = normalizeWikimediaThumbnailUrl(new URL(location, target).toString());
        if (!redirected) return null;
        target = redirected;
        continue;
      }
      if (!response.ok) return null;
      const contentType = (response.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
      if (!ALLOWED_MIME_TYPES.has(contentType)) return null;
      const declaredLength = Number(response.headers.get("content-length") ?? 0);
      if (declaredLength > MAX_WIKIMEDIA_THUMBNAIL_BYTES) return null;
      const body = await response.arrayBuffer();
      if (!body.byteLength || body.byteLength > MAX_WIKIMEDIA_THUMBNAIL_BYTES) return null;
      return { body, contentType };
    }
    return null;
  } catch { return null; }
  finally { clearTimeout(timer); }
}
