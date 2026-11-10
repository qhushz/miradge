import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("chat only starts image retrieval for explicit requests and appends results to both Normal and BYO streams", async () => {
  const chat = await read("../../routes/api/chat.ts");
  assert.ok(chat.includes("detectImageSearchIntent(latestUserText, previousConversationContext)"));
  assert.ok(chat.includes("mode === \"cowork\" && !imageSearchQuery"), "explicit image search must not be misrouted to the computer agent");
  assert.ok(chat.includes("searchWikimediaImages(imageSearchQuery)"), "image retrieval must only start after request authorization and quota checks");
  assert.ok(chat.includes('const responseMode = imageSearchQuery ? "chat" : mode'), "image search in Cowork mode must still receive a direct chat response");
  assert.ok(chat.includes("Your saved provider couldn't complete the text response"), "BYO provider failures must still return independently found images");
  const quotaCheck = chat.indexOf("if (!quota.allowed)");
  const searchStart = chat.indexOf("const imageSearchPromise =");
  assert.ok(searchStart > quotaCheck, "image retrieval must not start before quota authorization");
  assert.ok(chat.includes("appendImageSearchResults(result.stream, imageSearchPromise, imageSearchQuery)"), "BYO responses must append the same sourced images");
  assert.ok(chat.includes("appendImageSearchResults(stream, imageSearchPromise, imageSearchQuery)"), "Normal responses must append sourced images");
});

test("image search uses Wikimedia file namespace and validates image/source URLs", async () => {
  const server = await read("./image-search.server.ts");
  assert.ok(server.includes('gsrnamespace: "6"'), "search must be limited to Wikimedia file pages");
  assert.ok(server.includes('safeHttpsUrl(info.thumburl ?? info.url, "upload.wikimedia.org")'), "only Wikimedia-hosted HTTPS image URLs may be rendered");
  assert.ok(server.includes('safeHttpsUrl(info.descriptionurl, "commons.wikimedia.org")'), "source links must be validated Wikimedia HTTPS URLs");
  assert.ok(server.includes("LicenseShortName"), "license attribution must be included when available");
  assert.ok(server.includes("setTimeout(() => controller.abort(), 7000)"), "image search must have a bounded network request");
});


test("image search serves thumbnails through a constrained same-origin proxy", async () => {
  const server = await read("./image-proxy.server.ts");
  const route = await read("../../routes/api/image-proxy.ts");
  assert.ok(server.includes('url.hostname !== "upload.wikimedia.org"'));
  assert.ok(server.includes('url.pathname.startsWith("/wikipedia/commons/thumb/")'));
  assert.ok(server.includes("MAX_WIKIMEDIA_THUMBNAIL_BYTES"));
  assert.ok(route.includes('createFileRoute("/api/image-proxy")'));
  assert.ok(route.includes("fetchWikimediaThumbnail(safeUrl)"));
  assert.ok(route.includes('"X-Content-Type-Options": "nosniff"'));
});
