const test = require("node:test");
const assert = require("node:assert/strict");
const { createVoiceTaskRouter } = require("./voice-task-router.cjs");

test("runs safe voice commands instead of only previewing them", async () => {
  const calls = [];
  const router = createVoiceTaskRouter({
    preview: async task => ({ summary: "Open Chrome", requiresConfirmation: false }),
    run: async (task, options) => { calls.push({ task, options }); return { ok: true, message: "Chrome opened." }; },
    chat: async () => "chat"
  });
  const result = await router.handle("open Chrome");
  assert.equal(result.kind, "executed");
  assert.equal(result.reply, "Chrome opened.");
  assert.deepEqual(calls, [{ task: "open Chrome", options: { confirmed: false } }]);
});

test("requires spoken confirmation before risky tasks and then executes", async () => {
  const calls = [];
  const router = createVoiceTaskRouter({
    preview: async task => ({ summary: "Run Python file", requiresConfirmation: true }),
    run: async (task, options) => { calls.push({ task, options }); return { ok: true, message: "Python finished." }; },
    chat: async () => "chat"
  });
  const preview = await router.handle("run python hello.py");
  assert.equal(preview.kind, "confirmation-required");
  assert.equal(router.status().awaitingConfirmation, true);
  assert.equal(calls.length, 0);
  const result = await router.handle("confirm.");
  assert.equal(result.kind, "executed");
  assert.equal(result.reply, "Python finished.");
  assert.deepEqual(calls, [{ task: "run python hello.py", options: { confirmed: true } }]);
  assert.equal(router.status().awaitingConfirmation, false);
});

test("voice cancellation discards a pending risky task", async () => {
  let runs = 0;
  const router = createVoiceTaskRouter({
    preview: async () => ({ summary: "Type text", requiresConfirmation: true }),
    run: async () => { runs += 1; return { message: "done" }; },
    chat: async () => "chat"
  });
  await router.handle("type text hello");
  const result = await router.handle("cancel.");
  assert.equal(result.kind, "cancelled");
  assert.equal(runs, 0);
});

test("routes ordinary speech to local chat when it is not a local command", async () => {
  const router = createVoiceTaskRouter({
    preview: async () => { throw new Error("Not a local command"); },
    run: async () => { throw new Error("should not run"); },
    chat: async text => "You said: " + text
  });
  const result = await router.handle("explain recursion");
  assert.equal(result.kind, "chat");
  assert.equal(result.reply, "You said: explain recursion");
});

test("does not silently fall back to chat when a local action fails", async () => {
  let chatCalls = 0;
  const router = createVoiceTaskRouter({
    preview: async () => ({ summary: "Open Chrome", requiresConfirmation: false }),
    run: async () => { throw new Error("Chrome unavailable"); },
    chat: async () => { chatCalls += 1; return "chat"; }
  });
  const result = await router.handle("open Chrome");
  assert.equal(result.kind, "error");
  assert.match(result.reply, /Chrome unavailable/);
  assert.equal(chatCalls, 0);
});
