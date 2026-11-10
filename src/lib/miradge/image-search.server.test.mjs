import test from "node:test";
import assert from "node:assert/strict";
import {
  appendImageSearchResults,
  formatImageSearchMarkdown,
  parseBingImageResults,
  scoreWebImageTitle,
} from "./image-search.server.ts";

const bingHtml = [
  '<a class="iusc" m="{&quot;t&quot;:&quot;Bugatti Chiron side view&quot;,&quot;turl&quot;:&quot;https://tse1.mm.bing.net/th?id=OIP.side&amp;pid=Api&quot;,&quot;purl&quot;:&quot;https://example.com/bugatti-side&quot;}"></a>',
  '<a class="iusc" m="{&quot;t&quot;:&quot;Bugatti Chiron front view&quot;,&quot;turl&quot;:&quot;https://tse2.mm.bing.net/th?id=OIP.front&amp;pid=Api&quot;,&quot;purl&quot;:&quot;https://example.org/bugatti-front&quot;}"></a>',
  '<a class="iusc" m="{&quot;t&quot;:&quot;Bugatti Chiron interior&quot;,&quot;turl&quot;:&quot;https://tse3.mm.bing.net/th?id=OIP.interior&amp;pid=Api&quot;,&quot;purl&quot;:&quot;https://example.net/bugatti-interior&quot;}"></a>',
  '<a class="iusc" m="{&quot;t&quot;:&quot;Random landscape&quot;,&quot;turl&quot;:&quot;https://tse4.mm.bing.net/th?id=OIP.random&amp;pid=Api&quot;,&quot;purl&quot;:&quot;https://example.net/random&quot;}"></a>',
];

const sample = [
  { title: "Bugatti Chiron side view", thumbnailUrl: "https://tse1.mm.bing.net/th?id=OIP.side&pid=Api", sourceUrl: "https://example.com/bugatti-side" },
  { title: "Bugatti Chiron front view", thumbnailUrl: "https://tse2.mm.bing.net/th?id=OIP.front&pid=Api", sourceUrl: "https://example.org/bugatti-front" },
];

test("web image parser extracts distinct Bing thumbnails and original publisher pages", () => {
  const results = parseBingImageResults(bingHtml.join(""), "Bugatti Chiron");
  assert.equal(results.length, 3);
  assert.ok(results.every((item) => item.thumbnailUrl.startsWith("https://tse")));
  assert.ok(results.every((item) => !item.sourceUrl.includes("wikimedia")));
  assert.equal(new Set(results.map((item) => item.thumbnailUrl)).size, results.length);
});

test("web image parser rejects untrusted thumbnail hosts and invalid source URLs", () => {
  const malicious = '<a m="{&quot;t&quot;:&quot;Bugatti Chiron&quot;,&quot;turl&quot;:&quot;https://evil.example/image.jpg&quot;,&quot;purl&quot;:&quot;https://example.com/source&quot;}"></a>';
  const badSource = '<a m="{&quot;t&quot;:&quot;Bugatti Chiron&quot;,&quot;turl&quot;:&quot;https://tse1.mm.bing.net/image.jpg&quot;,&quot;purl&quot;:&quot;javascript:alert(1)&quot;}"></a>';
  assert.deepEqual(parseBingImageResults(malicious + badSource, "Bugatti Chiron"), []);
});

test("web image title ranking rejects unrelated images", () => {
  assert.ok(scoreWebImageTitle("Bugatti Chiron", "Bugatti Chiron profile") > 0);
  assert.equal(scoreWebImageTitle("Bugatti Chiron", "Random landscape"), -1);
});

test("image formatting uses browser-loadable Bing thumbnails and per-result source links without fabricated attribution", () => {
  const markdown = formatImageSearchMarkdown("Bugatti Chiron", sample);
  assert.match(markdown, /\*\*Web images for Bugatti Chiron\*\*/);
  assert.ok(markdown.includes(sample[0].thumbnailUrl));
  assert.ok(markdown.includes(sample[1].sourceUrl));
  assert.doesNotMatch(markdown, /Wikimedia|License:|Credit:/);
});

test("image search distinguishes no results from provider unavailability", () => {
  assert.match(formatImageSearchMarkdown("Bugatti", []), /couldn't find suitable web images/);
  assert.match(formatImageSearchMarkdown("Bugatti", null), /temporarily unavailable/);
});

test("image results append after assistant streamed text", async () => {
  const encoder = new TextEncoder();
  const source = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode("Bugatti is a sports car marque."));
      controller.close();
    },
  });
  const stream = appendImageSearchResults(source, Promise.resolve(sample), "Bugatti Chiron");
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let output = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    output += decoder.decode(value, { stream: true });
  }
  assert.ok(output.indexOf("Bugatti is a sports car marque.") < output.indexOf("Web images for Bugatti Chiron"));
  assert.match(output, /tse1\.mm\.bing\.net/);
});
