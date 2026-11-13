const test = require("node:test");
const assert = require("node:assert/strict");
const { LocalAI } = require("./local-ai.cjs");

test("local chat rejects overlapping inference requests", async () => {
  const ai = Object.create(LocalAI.prototype);
  ai.chatInFlight = false;
  let finish;
  ai.runChat = () => new Promise((resolve) => { finish = resolve; });

  const first = ai.chat("first");
  await Promise.resolve();
  await assert.rejects(ai.chat("second"), /already running/i);
  finish({ answer: "first" });
  assert.deepEqual(await first, { answer: "first" });
  assert.equal(ai.chatInFlight, false);
});

test("local chat releases its single-flight lock after errors", async () => {
  const ai = Object.create(LocalAI.prototype);
  ai.chatInFlight = false;
  ai.runChat = async () => { throw new Error("inference failed"); };

  await assert.rejects(ai.chat("hello"), /inference failed/);
  assert.equal(ai.chatInFlight, false);
});
