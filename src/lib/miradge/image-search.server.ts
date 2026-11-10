export type WikimediaImage = {
  title: string; thumbnailUrl: string; sourceUrl: string; license: string | null; artist: string | null;
};
type CommonsPage = {
  title?: string;
  imageinfo?: Array<{ mime?: string; thumburl?: string; url?: string; descriptionurl?: string; extmetadata?: Record<string, { value?: string } | undefined> }>;
};
function stripHtml(value: string): string {
  return value.replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
}
function safeHttpsUrl(value: string | undefined, allowedHost: string): string | null {
  if (!value) return null;
  try { const url = new URL(value); return url.protocol === "https:" && url.hostname === allowedHost ? url.toString() : null; } catch { return null; }
}
function normalizedTerms(value: string): string[] {
  const stopWords = new Set(["the", "a", "an", "of", "for", "and", "photo", "photos", "picture", "pictures", "image", "images", "pic", "pics"]);
  return value.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(/\s+/).filter((term) => term.length > 1 && !stopWords.has(term));
}
/** Returns -1 for titles that do not sufficiently match the requested subject. */
export function scoreWikimediaTitle(query: string, title: string): number {
  const terms = normalizedTerms(query);
  const normalizedTitle = title.replace(/^File:/i, "").replace(/_/g, " ").normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  if (!terms.length || !normalizedTitle) return -1;
  const titleTerms = new Set(normalizedTitle.split(" "));
  const matched = terms.filter((term) => titleTerms.has(term));
  if (matched.length < (terms.length > 1 ? Math.ceil(terms.length / 2) : 1)) return -1;
  return matched.length * 10 + (matched.length === terms.length ? 8 : 0) + (normalizedTitle.includes(terms.join(" ")) ? 20 : 0);
}
export async function searchWikimediaImages(query: string): Promise<WikimediaImage[] | null> {
  const normalized = query.trim().slice(0, 120);
  if (normalized.length < 2) return [];
  const params = new URLSearchParams({ action: "query", generator: "search", gsrsearch: normalized, gsrnamespace: "6", gsrlimit: "30", prop: "imageinfo", iiprop: "url|extmetadata", iiurlwidth: "640", format: "json", formatversion: "2" });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const response = await fetch(`https://commons.wikimedia.org/w/api.php?${params.toString()}`, {
      signal: controller.signal, headers: { "User-Agent": "MIRADGE/1.0 (https://miradge.in)", Accept: "application/json" }, cache: "no-store",
    });
    if (!response.ok) return null;
    const data = (await response.json()) as { query?: { pages?: CommonsPage[] } };
    const pages = Array.isArray(data.query?.pages) ? data.query.pages : [];
    const ranked: Array<{ image: WikimediaImage; score: number }> = [];
    for (const page of pages) {
      const info = page.imageinfo?.[0];
      if (!info || (info.mime && !info.mime.startsWith("image/"))) continue;
      const thumbnailUrl = safeHttpsUrl(info.thumburl ?? info.url, "upload.wikimedia.org");
      const sourceUrl = safeHttpsUrl(info.descriptionurl, "commons.wikimedia.org");
      if (!thumbnailUrl || !sourceUrl) continue;
      const title = stripHtml(String(page.title ?? "Image").replace(/^File:/i, "").replace(/_/g, " ")) || "Image";
      const score = scoreWikimediaTitle(normalized, title);
      if (score < 0) continue;
      const license = info.extmetadata?.LicenseShortName?.value ? stripHtml(info.extmetadata.LicenseShortName.value) : null;
      const artist = info.extmetadata?.Artist?.value ? stripHtml(info.extmetadata.Artist.value) : null;
      ranked.push({ image: { title, thumbnailUrl, sourceUrl, license, artist }, score });
    }
    ranked.sort((a, b) => b.score - a.score || a.image.title.localeCompare(b.image.title));
    return ranked.slice(0, 4).map(({ image }) => image);
  } catch { return null; } finally { clearTimeout(timer); }
}
function escapeMarkdown(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/\[/g, "\\[").replace(/\]/g, "\\]").replace(/[\r\n]+/g, " ");
}
function markdownImageUrl(value: string): string { return value.replace(/\(/g, "%28").replace(/\)/g, "%29").replace(/\s/g, "%20"); }
export function formatImageSearchMarkdown(query: string, results: WikimediaImage[] | null): string {
  const safeQuery = escapeMarkdown(query);
  if (results === null) return `\n\nImage search is temporarily unavailable. I can still answer your question, but couldn't load the pictures this time.`;
  if (!results.length) return `\n\nI couldn't find suitable Wikimedia Commons images for **${safeQuery}**. Try a more specific name.`;
  const cards = results.slice(0, 4).map((image) => {
    const title = escapeMarkdown(image.title);
    const attribution = [image.license ? `License: ${escapeMarkdown(image.license)}` : null, image.artist ? `Credit: ${escapeMarkdown(image.artist)}` : null].filter(Boolean).join(" · ");
    return `![${title}](${markdownImageUrl(image.thumbnailUrl)})\n\n[View source and license](${image.sourceUrl})${attribution ? ` · ${attribution}` : ""}`;
  });
  return `\n\n**Images for ${safeQuery}**\n\n${cards.join("\n\n")}\n\nImages are from Wikimedia Commons. Open each source page for full license and attribution details.`;
}
export function appendImageSearchResults(stream: ReadableStream<Uint8Array>, resultsPromise: Promise<WikimediaImage[] | null>, query: string): ReadableStream<Uint8Array> {
  const reader = stream.getReader(); const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        while (true) { const { done, value } = await reader.read(); if (done) break; controller.enqueue(value); }
        const results = await resultsPromise; const appendix = formatImageSearchMarkdown(query, results);
        if (appendix) controller.enqueue(encoder.encode(appendix)); controller.close();
      } catch (error) { controller.error(error); }
    },
    cancel(reason) { return reader.cancel(reason); },
  });
}
