import test from "node:test";
import assert from "node:assert/strict";
import {
  appendImageSearchResults,
  formatImageSearchMarkdown,
} from "./image-search.server.ts";

const sample = [{
  title: "Albert Einstein",
  thumbnailUrl: "https://upload.wikimedia.org/example/einstein.jpg",
  sourceUrl: "https://commons.wikimedia.org/wiki/File:Albert_Einstein.jpg",
  license: "CC BY-SA 4.0",
  artist: "Example Photographer",
}];

test("image result formatting includes thumbnails, source links, and license attribution", () => {
  const markdown = formatImageSearchMarkdown("Einstein", sample);
  assert.match(markdown, /\*\*Images for Einstein\*\*/);
  assert.match(markdown, /!\[Albert Einstein\]\(https:\/\/upload\.wikimedia\.org/);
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
