// Browser-oriented image search using Bing Images' public HTML results.
// Only Bing's own thumbnail CDN is embedded; each card links to its original publisher page.
export type WebImage = {
  title: string;
  thumbnailUrl: string;
  sourceUrl: string;
};

function decodeHtml(value: string): string {
  return value
    .replace(/&quot;|&#34;|&#x22;/gi, '"')
    .replace(/&#39;|&#x27;|&apos;/gi, "'")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#x([\da-f]{1,6});/gi, (_match, code) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&#(\d{1,6});/g, (_match, code) => String.fromCodePoint(Number(code)));
}

function stripHtml(value: string): string {
  return decodeHtml(value.replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 140);
}

function safeBingThumbnail(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2048) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || !/^tse\d+\.mm\.bing\.net$/i.test(url.hostname)) return null;
    if (url.username || url.password || (url.port && url.port !== "443")) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function safeSourcePage(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2048) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || !url.hostname || url.username || url.password) return null;
    if (url.port && url.port !== "443") return null;
    if (/^(localhost|.*\.localhost|.*\.local)$/i.test(url.hostname)) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function normalizedTerms(value: string): string[] {
  const stopWords = new Set(["the", "a", "an", "of", "for", "and", "photo", "photos", "picture", "pictures", "image", "images", "pic", "pics"]);
  return value.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(/\s+/).filter((term) => term.length > 1 && !stopWords.has(term));
}

export function scoreWebImageTitle(query: string, title: string): number {
  const terms = normalizedTerms(query);
  const normalizedTitle = title.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  if (!terms.length || !normalizedTitle) return -1;
  const titleTerms = new Set(normalizedTitle.split(" "));
  const matched = terms.filter((term) => titleTerms.has(term));
  if (matched.length < (terms.length > 1 ? Math.ceil(terms.length / 2) : 1)) return -1;
  return matched.length * 10 + (matched.length === terms.length ? 8 : 0) + (normalizedTitle.includes(terms.join(" ")) ? 20 : 0);
}

/** Parse Bing's embedded image-result metadata without trusting arbitrary HTML URLs. */
export function parseBingImageResults(html: string, query: string): WebImage[] {
  const ranked: Array<{ image: WebImage; score: number }> = [];
  const seen = new Set<string>();
  for (const match of html.matchAll(/\bm="([^"]+)"/g)) {
    let metadata: Record<string, unknown>;
    try {
      metadata = JSON.parse(decodeHtml(match[1])) as Record<string, unknown>;
    } catch {
      continue;
    }
    const thumbnailUrl = safeBingThumbnail(metadata.turl);
    const sourceUrl = safeSourcePage(metadata.purl);
    const title = stripHtml(String(metadata.t ?? ""));
    if (!thumbnailUrl || !sourceUrl || !title || seen.has(thumbnailUrl)) continue;
    const score = scoreWebImageTitle(query, title);
    if (score < 0) continue;
    seen.add(thumbnailUrl);
    ranked.push({ image: { title, thumbnailUrl, sourceUrl }, score });
  }
  ranked.sort((a, b) => b.score - a.score || a.image.title.localeCompare(b.image.title));
  return ranked.slice(0, 6).map(({ image }) => image);
}

export async function searchWebImages(query: string): Promise<WebImage[] | null> {
  const normalized = query.trim().slice(0, 120);
  if (normalized.length < 2) return [];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6500);
  try {
    const params = new URLSearchParams({ q: normalized, form: "HDRSC3", first: "1", count: "30" });
    const response = await fetch(`https://www.bing.com/images/search?${params.toString()}`, {
      signal: controller.signal,
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/122 Safari/537.36",
        Accept: "text/html,application/xhtml+xml",
      },
      cache: "no-store",
    });
    if (!response.ok) return null;
    const html = await response.text();
    return parseBingImageResults(html, normalized);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function escapeMarkdown(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/\[/g, "\\[").replace(/\]/g, "\\]").replace(/[\r\n]+/g, " ");
}

export function formatImageSearchMarkdown(query: string, results: WebImage[] | null): string {
  const safeQuery = escapeMarkdown(query);
  if (results === null) return `\n\nWeb image search is temporarily unavailable. I can still answer your question, but couldn't retrieve pictures this time.`;
  if (!results.length) return `\n\nI couldn't find suitable web images for **${safeQuery}**. Try a more specific name.`;
  const cards = results.slice(0, 6).map((image) => {
    const title = escapeMarkdown(image.title);
    return `![${title}](${image.thumbnailUrl})\n\n[Open original image source](${image.sourceUrl})`;
  });
  return `\n\n**Web images for ${safeQuery}**\n\n${cards.join("\n\n")}\n\nImages are thumbnails from Bing Images results. Open each source link to visit the original publisher.`;
}

export function appendImageSearchResults(stream: ReadableStream<Uint8Array>, resultsPromise: Promise<WebImage[] | null>, query: string): ReadableStream<Uint8Array> {
  const reader = stream.getReader();
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          controller.enqueue(value);
        }
        const results = await resultsPromise;
        const appendix = formatImageSearchMarkdown(query, results);
        if (appendix) controller.enqueue(encoder.encode(appendix));
        controller.close();
      } catch (error) {
        controller.error(error);
      }
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });
}
