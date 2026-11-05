import test from "node:test";
import assert from "node:assert/strict";
import { detectImageSearchIntent } from "./image-search-intent.ts";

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
  assert.equal(detectImageSearchIntent("Show me photos of Bugatti"), "Bugatti");
  assert.equal(detectImageSearchIntent("Search for photos of Bugatti"), "Bugatti");
  assert.equal(detectImageSearchIntent("Search images for Bugatti"), "Bugatti");
  assert.equal(detectImageSearchIntent("Find pictures of the Eiffel Tower"), "Eiffel Tower");
  assert.equal(detectImageSearchIntent("Show me Einstein's photos"), "Einstein");
});

test("pronoun image requests can resolve the most recent named subject from prior user context", () => {
  assert.equal(detectImageSearchIntent("Show me his pics", "Who is Albert Einstein?"), "Albert Einstein");
  assert.equal(detectImageSearchIntent("Show me its photos", "What is Bugatti?"), "Bugatti");
});
