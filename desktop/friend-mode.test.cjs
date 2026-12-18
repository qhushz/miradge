"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createFriendMode } = require("./friend-mode.cjs");
const { parseFastIntent } = require("./local-agent.cjs");

test("answers requests and questions, ignores background chatter and noise", () => {
  let t = 1000;
  const f = createFriendMode({ fast: parseFastIntent, now: () => t });
  for (const yes of ["open youtube", "what's the weather like today", "tell me a joke", "miradge are you there", "youtube kholo", "can you explain this error", "set a timer for ten minutes"]) { t += 60000; assert.equal(f.shouldRespond(yes), true, yes); }
  for (const no of ["Thank you.", "uh", "", "you", "and then she said the dinner was ready", "the match starts at eight tonight"]) { t += 60000; assert.equal(f.shouldRespond(no), false, no); }
});

test("a short follow-up right after a conversation is answered, but not minutes later", () => {
  let t = 1000;
  const f = createFriendMode({ fast: parseFastIntent, now: () => t });
  assert.equal(f.shouldRespond("what is a black hole"), true);
  t += 8000; assert.equal(f.shouldRespond("and how big are they"), true);
  t += 120000; assert.equal(f.shouldRespond("and how big are they"), false);
});
