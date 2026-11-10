import test from "node:test";
import assert from "node:assert/strict";
import {
  appendImageSearchResults,
  formatImageSearchMarkdown,
  scoreWikimediaTitle,
} from "./image-search.server.ts";
import { fetchWikimediaThumbnail, normalizeWikimediaThumbnailUrl } from "./image-proxy.server.ts";

const sample = [{
  title: "Albert Einstein",
  thumbnailUrl: "https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/einstein.jpg/640px-einstein.jpg",
  sourceUrl: "https://commons.wikimedia.org/wiki/File:Albert_Einstein.jpg",
  license: "CC BY-SA 4.0",
  artist: "Example Photographer",
}];

test("image result formatting includes thumbnails, source links, and license attribution", () => {
  const markdown = formatImageSearchMarkdown("Einstein", sample);
  assert.match(markdown, /\*\*Images for Einstein\*\*/);
  assert.match(markdown, /!\[Albert Einstein\]\(\/api\/image-proxy\?url=/);\n  assert.ok(markdown.includes(encodeURIComponent(sample[0].thumbnailUrl)));
  assert.match(markdown, /View source and license/);
  assert.match(markdown, /CC BY-SA 4\.0/);
  assert.match(markdown, /Example Photographer/);
});

test("image search distinguishes no results from provider unavailability", () => {
  assert.match(formatImageSearchMarkdown("Einstein", []), /couldn't find suitable/);
  assert.match(formatImageSearchMarkdown("Einstein", null), /temporarily unavailable/);
});

test("image results append after the assistant's streamed text", async () => {
  const encoder = new TextEncoder();
  const source = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode("Albert Einstein was a physicist."));
      controller.close();
    },
  });
  const stream = appendImageSearchResults(source, Promise.resolve(sample), "Einstein");
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let output = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    output += decoder.decode(value, { stream: true });
  }
  assert.ok(output.indexOf("Albert Einstein was a physicist.") < output.indexOf("Images for Einstein"));
  assert.match(output, /!\[Albert Einstein\]/);
});

test("image search rejects unrelated titles and ranks matching subject titles higher", () => {
  assert.ok(scoreWikimediaTitle("Albert Einstein", "Albert Einstein in 1921.jpg") > 0);
  assert.ok(scoreWikimediaTitle("Eiffel Tower", "Eiffel Tower at sunset.jpg") > 0);
  assert.equal(scoreWikimediaTitle("Albert Einstein", "Random landscape in France.jpg"), -1);
  assert.ok(scoreWikimediaTitle("Albert Einstein", "Albert Einstein portrait.jpg") > scoreWikimediaTitle("Albert Einstein", "Einstein lecture hall.jpg"));
});


test("image Markdown uses a same-origin thumbnail proxy", () => {
  const url = "https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/portrait_(cropped).jpg/640px-portrait.jpg";
  const markdown = formatImageSearchMarkdown("Einstein", [{ ...sample[0], thumbnailUrl: url }]);
  assert.match(markdown, /!\[Albert Einstein\]\(\/api\/image-proxy\?url=/);
  assert.ok(markdown.includes(encodeURIComponent(url)));
});

test("image proxy only accepts HTTPS Wikimedia Commons thumbnail URLs", () => {
  const valid = "https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/file.jpg/640px-file.jpg";
  assert.ok(normalizeWikimediaThumbnailUrl(valid));
  assert.equal(normalizeWikimediaThumbnailUrl(valid.replace("https:", "http:")), null);
  assert.equal(normalizeWikimediaThumbnailUrl(valid.replace("upload.wikimedia.org", "upload.wikimedia.org.evil.test")), null);
  assert.equal(normalizeWikimediaThumbnailUrl("https://127.0.0.1/wikipedia/commons/thumb/a/ab/file.jpg/640px-file.jpg"), null);
  assert.equal(normalizeWikimediaThumbnailUrl("https://upload.wikimedia.org/wikipedia/commons/file.jpg"), null);
  assert.equal(normalizeWikimediaThumbnailUrl(valid.replace("https://", "https://user:pass@")), null);
});

test("image proxy follows only Wikimedia redirects and returns image bytes", async () => {
  const start = "https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/file.jpg/640px-file.jpg";
  const target = "https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/final.jpg/640px-final.jpg";
  const calls = [];
  const fetcher = async (url) => {
    calls.push(url);
    if (calls.length === 1) return new Response(null, { status: 302, headers: { Location: target } });
    return new Response(new Uint8Array([255, 216, 255]), { status: 200, headers: { "Content-Type": "image/jpeg" } });
  };
  const result = await fetchWikimediaThumbnail(start, fetcher);
  assert.equal(calls.length, 2);
  assert.equal(result.contentType, "image/jpeg");
  assert.equal(result.body.byteLength, 3);
});

test("image proxy rejects off-host redirects and non-image responses", async () => {
  const start = "https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/file.jpg/640px-file.jpg";
  const offHost = await fetchWikimediaThumbnail(start, async () =>
    new Response(null, { status: 302, headers: { Location: "https://example.com/steal" } }),
  );
  assert.equal(offHost, null);
  const html = await fetchWikimediaThumbnail(start, async () =>
    new Response("<html>blocked</html>", { status: 200, headers: { "Content-Type": "text/html" } }),
  );
  assert.equal(html, null);
});

