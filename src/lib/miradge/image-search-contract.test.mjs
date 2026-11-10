import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("chat only starts image retrieval for explicit requests and appends results to Normal and BYO streams", async () => {
  const chat = await read("../../routes/api/chat.ts");
  assert.ok(chat.includes("detectImageSearchIntent(latestUserText, previousConversationContext)"));
  assert.ok(chat.includes('mode === "cowork" && !imageSearchQuery'), "explicit image search must not be misrouted to the computer agent");
  assert.ok(chat.includes("searchWebImages(imageSearchQuery)"), "image retrieval must use web image search only after authorization and quota checks");
  assert.ok(!chat.includes("searchWikimediaImages"), "chat must not call the Wikimedia-only provider");
  assert.ok(chat.includes('const responseMode = imageSearchQuery ? "chat" : mode'));
  assert.ok(chat.includes("Your saved provider couldn't complete the text response"));
  const quotaCheck = chat.indexOf("if (!quota.allowed)");
  const searchStart = chat.indexOf("const imageSearchPromise =");
  assert.ok(searchStart > quotaCheck, "image retrieval must not start before quota authorization");
  assert.ok(chat.includes("appendImageSearchResults(result.stream, imageSearchPromise, imageSearchQuery)"));
  assert.ok(chat.includes("appendImageSearchResults(stream, imageSearchPromise, imageSearchQuery)"));
});

test("image search retrieves Bing browser thumbnails and validates their host and publisher URLs", async () => {
  const server = await read("./image-search.server.ts");
  assert.ok(server.includes('https://www.bing.com/images/search?'));
  assert.ok(server.includes('/^tse\\d+\\.mm\\.bing\\.net$/i'));
  assert.ok(server.includes("safeSourcePage"));
  assert.ok(server.includes("parseBingImageResults"));
  assert.ok(!server.includes("commons.wikimedia.org"));
  assert.ok(!server.includes("LicenseShortName"));
  assert.ok(server.includes("setTimeout(() => controller.abort(), 6500)"));
});
