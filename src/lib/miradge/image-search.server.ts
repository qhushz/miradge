export type WikimediaImage = {
  title: string;
  thumbnailUrl: string;
  sourceUrl: string;
  license: string | null;
  artist: string | null;
};

type CommonsPage = {
  title?: string;
  imageinfo?: Array<{
    mime?: string;
    thumburl?: string;
    url?: string;
    descriptionurl?: string;
    extmetadata?: Record<string, { value?: string } | undefined>;
  }>;
};

function stripHtml(value: string): string {
  return value
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

function safeHttpsUrl(value: string | undefined, allowedHost: string): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === allowedHost ? url.toString() : null;
  } catch {
    return null;
  }
}

export async function searchWikimediaImages(query: string): Promise<WikimediaImage[] | null> {
  const normalized = query.trim().slice(0, 120);
  if (normalized.length < 2) return [];

  const params = new URLSearchParams({
    action: "query",
    generator: "search",
    gsrsearch: normalized,
    gsrnamespace: "6",
    gsrlimit: "10",
    prop: "imageinfo",
    iiprop: "url|extmetadata",
    iiurlwidth: "640",
    format: "json",
    formatversion: "2",
  });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);

  try {
    const response = await fetch(`https://commons.wikimedia.org/w/api.php?${params.toString()}`, {
      signal: controller.signal,
      headers: {
        "User-Agent": "MIRADGE/1.0 (https://miradge.in)",
        Accept: "application/json",
      },
      cache: "no-store",
    });
    if (!response.ok) return null;

    const data = (await response.json()) as { query?: { pages?: CommonsPage[] } };
    const pages = Array.isArray(data.query?.pages) ? data.query.pages : [];
    const results: WikimediaImage[] = [];

    for (const page of pages) {
      const info = page.imageinfo?.[0];
      if (!info || (info.mime && !info.mime.startsWith("image/"))) continue;
      const thumbnailUrl = safeHttpsUrl(info.thumburl ?? info.url, "upload.wikimedia.org");
      const sourceUrl = safeHttpsUrl(info.descriptionurl, "commons.wikimedia.org");
      if (!thumbnailUrl || !sourceUrl) continue;

      const rawTitle = String(page.title ?? "Image").replace(/^File:/i, "").replace(/_/g, " ");
      const title = stripHtml(rawTitle) || "Image";
      const license = info.extmetadata?.LicenseShortName?.value
        ? stripHtml(info.extmetadata.LicenseShortName.value)
        : null;
      const artist = info.extmetadata?.Artist?.value
        ? stripHtml(info.extmetadata.Artist.value)
        : null;

      results.push({ title, thumbnailUrl, sourceUrl, license, artist });
      if (results.length >= 4) break;
    }

    return results;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function escapeMarkdown(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/\[/g, "\\[").replace(/\]/g, "\\]").replace(/[\r\n]+/g, " ");
}

export function formatImageSearchMarkdown(
  query: string,
  results: WikimediaImage[] | null,
): string {
  const safeQuery = escapeMarkdown(query);
  if (results === null) {
    return `\n\nImage search is temporarily unavailable. I can still answer your question, but couldn't load the pictures this time.`;
  }
  if (!results.length) {
    return `\n\nI couldn't find suitable Wikimedia Commons images for **${safeQuery}**. Try a more specific name.`;
  }

  const cards = results.slice(0, 4).map((image) => {
    const title = escapeMarkdown(image.title);
    const attribution = [
      image.license ? `License: ${escapeMarkdown(image.license)}` : null,
      image.artist ? `Credit: ${escapeMarkdown(image.artist)}` : null,
    ].filter(Boolean).join(" · ");
    return `![${title}](${image.thumbnailUrl})\n\n[View source and license](${image.sourceUrl})${attribution ? ` · ${attribution}` : ""}`;
  });

  return `\n\n**Images for ${safeQuery}**\n\n${cards.join("\n\n")}\n\nImages are from Wikimedia Commons. Open each source page for full license and attribution details.`;
}

export function appendImageSearchResults(
  stream: ReadableStream<Uint8Array>,
  resultsPromise: Promise<WikimediaImage[] | null>,
  query: string,
): ReadableStream<Uint8Array> {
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
