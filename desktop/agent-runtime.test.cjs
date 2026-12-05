const test = require("node:test");
const assert = require("node:assert/strict");
const { AgentRuntime, validatePlan, clipOutput } = require("./agent-runtime.cjs");

test("validates bounded structured plans and tool identifiers", () => {
  assert.deepEqual(validatePlan({ summary: "Do task", steps: [{ tool: "read_file", args: { path: "x" }, reason: "Read context" }] }), [
    { tool: "read_file", args: { path: "x" }, reason: "Read context" }
  ]);
  assert.throws(() => validatePlan({ summary: "x", steps: Array(9).fill({ tool: "read_file", args: {}, reason: "x" }) }), /1 to 8 steps/);
  assert.throws(() => validatePlan({ summary: "x", steps: [{ tool: "run-shell", args: {}, reason: "x" }] }), /Invalid tool name/);
});

test("executes plan steps in order and reports observations", async () => {
  const events = [];
  const runtime = new AgentRuntime({
    planner: async () => ({ summary: "Read then summarize", steps: [
      { tool: "read", args: { file: "a" }, reason: "Get source" },
      { tool: "summarize", args: { text: "input" }, reason: "Summarize result" }
    ] }),
    tools: {
      read: { validate: async args => args, execute: async () => "file content" },
      summarize: { validate: async args => args, execute: async args => "summary of " + args.text }
    },
    onProgress: event => events.push(event.state)
  });
  const result = await runtime.run("summarize a file");
  assert.equal(result.ok, true);
  assert.equal(result.history.length, 2);
  assert.equal(result.history[0].observation, "file content");
  assert.deepEqual(events, ["planning", "planned", "executing", "observed", "executing", "observed", "completed"]);
});

test("requires approval before sensitive tool execution", async () => {
  let executed = false;
  const runtime = new AgentRuntime({
    planner: async () => ({ summary: "Send mail", steps: [{ tool: "send", args: { to: "x" }, reason: "Send requested message" }] }),
    tools: { send: { requiresApproval: true, validate: async args => args, execute: async () => { executed = true; return "sent"; } } },
    requestApproval: async () => false
  });
  const result = await runtime.run("send email");
  assert.equal(result.cancelled, true);
  assert.equal(executed, false);
});

test("stops before executing the next step after cancellation", async () => {
  const controller = new AbortController();
  let calls = 0;
  const runtime = new AgentRuntime({
    planner: async () => ({ summary: "Two actions", steps: [
      { tool: "first", args: {}, reason: "first" },
      { tool: "second", args: {}, reason: "second" }
    ] }),
    tools: {
      first: { validate: async args => args, execute: async () => { calls += 1; controller.abort(); return "done"; } },
      second: { validate: async args => args, execute: async () => { calls += 1; return "bad"; } }
    }
  });
  const result = await runtime.run("do two actions", { signal: controller.signal });
  assert.equal(result.cancelled, true);
  assert.equal(calls, 1);
});

test("clips oversized tool observations", () => {
  assert.match(clipOutput("x".repeat(20), 8), /output clipped/);
});


test("bounds planner time and rejects an unresolved plan", async () => {
  const runtime = new AgentRuntime({
    planner: () => new Promise(() => {}),
    tools: {},
    limits: { plannerTimeoutMs: 15 }
  });
  await assert.rejects(runtime.run("do work"), /Planning timed out/);
});

test("cancellation interrupts a pending planner", async () => {
  const controller = new AbortController();
  const runtime = new AgentRuntime({
    planner: () => new Promise(() => {}),
    tools: {}
  });
  const pending = runtime.run("do work", { signal: controller.signal });
  controller.abort(new Error("User cancelled."));
  await assert.rejects(pending, /User cancelled/);
});

test("tool timeout rejects and clears its timeout guard", async () => {
  const runtime = new AgentRuntime({
    planner: async () => ({ summary: "Run a tool", steps: [{ tool: "slow", args: {}, reason: "Test timeout" }] }),
    tools: { slow: { validate: async args => args, execute: () => new Promise(() => {}) } },
    limits: { stepTimeoutMs: 15 }
  });
  await assert.rejects(runtime.run("run slow tool"), /Tool \(slow\) timed out/);
});

test("rejects oversized serialized plan arguments", () => {
  assert.throws(() => validatePlan({
    summary: "small summary",
    steps: [{ tool: "read", args: { content: "x".repeat(9000) }, reason: "read" }]
  }), /Plan payload is too large/);
});
