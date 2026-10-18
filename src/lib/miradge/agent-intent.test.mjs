import assert from "node:assert/strict";
import test from "node:test";

import { detectAgentIntent } from "./agent-intent.ts";

function message(content) {
  return [{ role: "user", content }];
}

test("hands social profile requests to the browser search page", () => {
  const intent = detectAgentIntent(message("open profile of Diljit Dosanjh on Instagram"));
  assert.ok(intent);
  assert.equal(intent.kind, "browser");
  assert.deepEqual(intent.instructions.actions, []);
  assert.match(intent.instructions.goal, /https:\/\/www\.instagram\.com\/explore\/search\/keyword\/\?q=Diljit%20Dosanjh/);
  assert.match(intent.instructions.goal, /Diljit Dosanjh/);
});

test("hands platform search requests to the browser", () => {
  const intent = detectAgentIntent(message("open Instagram and search for Taylor Swift"));
  assert.ok(intent);
  assert.deepEqual(intent.instructions.actions, []);
  assert.match(intent.instructions.goal, /https:\/\/www\.instagram\.com\/explore\/search\/keyword\/\?q=Taylor%20Swift/);
  assert.match(intent.instructions.goal, /Taylor Swift/);
});

test("keeps direct site navigation working", () => {
  const intent = detectAgentIntent(message("open Gmail"));
  assert.ok(intent);
  assert.equal(intent.instructions.actions[0].url, "https://mail.google.com/");
});

test("keeps explicit URLs as direct navigation even when they have query parameters", () => {
  const intent = detectAgentIntent(message("open https://example.com/search?q=hello"));
  assert.ok(intent);
  assert.deepEqual(intent.instructions.actions, [{ action: "open", url: "https://example.com/search?q=hello" }]);
  assert.equal(intent.instructions.goal, undefined);
});

test("does not turn ordinary questions into agent tasks", () => {
  assert.equal(detectAgentIntent(message("Can you explain Instagram search?")), null);
});

test("uses the latest user message, not an earlier request", () => {
  const intent = detectAgentIntent([
    { role: "user", content: "open Instagram" },
    { role: "assistant", content: "Okay" },
    { role: "user", content: "Thanks, now explain how profiles work" },
  ]);
  assert.equal(intent, null);
});
