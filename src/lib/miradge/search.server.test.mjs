import test from "node:test";
import assert from "node:assert/strict";
import { needsSearch } from "./search.server.ts";

test("ordinary identity and explanatory questions do not trigger live search", () => {
  assert.equal(needsSearch("Who is Albert Einstein?"), false);
  assert.equal(needsSearch("What happened in the story?"), false);
  assert.equal(needsSearch("Explain how photosynthesis works"), false);
});

test("freshness and explicit research requests still trigger live search", () => {
  assert.equal(needsSearch("What is the latest Gemini model today?"), true);
  assert.equal(needsSearch("Compare current pricing for these providers"), true);
  assert.equal(needsSearch("Research the security trade-offs and cite sources"), true);
});
