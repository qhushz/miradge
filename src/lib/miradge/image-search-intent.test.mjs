import test from "node:test";
import assert from "node:assert/strict";
import { detectImageSearchIntent, isImageSearchRequest, isUnresolvedImageSearchRequest } from "./image-search-intent.ts";

test("image retrieval triggers only when the user explicitly asks for photos or pictures", () => {
  assert.equal(detectImageSearchIntent("Who is Einstein?"), null);
  assert.equal(detectImageSearchIntent("What is Bugatti?"), null);
  assert.equal(detectImageSearchIntent("Generate an image of a dragon"), null);
  assert.equal(detectImageSearchIntent("Create a picture of a dragon"), null);
  assert.equal(detectImageSearchIntent("Show me pictures"), null);
  assert.equal(detectImageSearchIntent("Search images for Einstein and download the first result"), null);
  assert.equal(detectImageSearchIntent("Show me photos of Bugatti and open the first image"), null);
});

test("explicit image requests extract a concrete subject", () => {
  assert.equal(detectImageSearchIntent("Who is Einstein? Show me his pics"), "Einstein");
  assert.equal(detectImageSearchIntent("What is Bugatti? Show me its pictures"), "Bugatti");
  assert.equal(detectImageSearchIntent("What is Bugatti show me pics"), "Bugatti");
  assert.equal(detectImageSearchIntent("What is Bugatti? show me pics"), "Bugatti");
  assert.equal(detectImageSearchIntent("Show me photos of Bugatti"), "Bugatti");
  assert.equal(detectImageSearchIntent("Search for photos of Bugatti"), "Bugatti");
  assert.equal(detectImageSearchIntent("Search images for Bugatti"), "Bugatti");
  assert.equal(detectImageSearchIntent("Find pictures of the Eiffel Tower"), "Eiffel Tower");
  assert.equal(detectImageSearchIntent("Show me Einstein's photos"), "Einstein");
});

test("generic photo requests resolve the subject from earlier conversation turns", () => {
  assert.equal(detectImageSearchIntent("show me photos/", "user: What is Bugatti?"), "Bugatti");
  assert.equal(detectImageSearchIntent("Show me photos/", "assistant: Bugatti is known for the Chiron."), "Bugatti");
  assert.equal(detectImageSearchIntent("Show me photos/", "user: Albert Einstein"), "Albert Einstein");
  assert.equal(detectImageSearchIntent("Show me photos/", "assistant: Sure, let me know if you need anything else. Earlier we discussed Bugatti."), "Bugatti");
});

test("a short subject reply completes a pending photo clarification", () => {
  const context = "user: What is Bugatti show me pics\nassistant: Sure — what would you like photos of?";
  assert.equal(detectImageSearchIntent("Bugatti Chiron", context), "Bugatti Chiron");
  assert.equal(isUnresolvedImageSearchRequest("Bugatti Chiron", context), false);
  assert.equal(detectImageSearchIntent("Bugatti Chiron", "assistant: What would you like pictures of?"), "Bugatti Chiron");
  assert.equal(detectImageSearchIntent("Bugatti Chiron", "assistant: Bugatti is a French car brand."), null);
  assert.equal(detectImageSearchIntent("open Bugatti Chiron", context), null);
});

test("generic photo requests without a subject are clarified instead of sent to the model", () => {
  assert.equal(isImageSearchRequest("show me photos/"), true);
  assert.equal(isUnresolvedImageSearchRequest("show me photos/"), true);
  assert.equal(isUnresolvedImageSearchRequest("show me photos/", "user: What is Bugatti?"), false);
  assert.equal(isImageSearchRequest("Tell me about Bugatti"), false);
});
