"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createBrain } = require("./agent-brain.cjs");

async function runMode(mode, risk) {
  let executions = 0;
  let approvals = 0;
  const decisions = [
    { type: "tool_call", tool: "sample_action", args: {}, say: "I can do that." },
    { type: "final", say: "Stopped safely." }
  ];
  const brain = createBrain({
    llm: async () => decisions.shift(),
    tools: {
      sample_action: {
        risk,
        description: "Test action",
        execute: async () => { executions += 1; return "executed"; }
      }
    },
    getExecutionMode: () => mode,
    requestApproval: async () => { approvals += 1; return true; }
  });
  const result = await brain.run("Test the execution mode.");
  return { executions, approvals, result };
}

test("guide mode never executes a tool, including read-only tools", async () => {
  const read = await runMode("guide", "read");
  const write = await runMode("guide", "write");
  assert.equal(read.executions, 0);
  assert.equal(write.executions, 0);
  assert.equal(read.approvals, 0);
  assert.equal(write.approvals, 0);
  assert.ok(read.result.steps.some(step => step.status === "guided"));
});

test("dry-run allows read-only tools and previews writes without executing", async () => {
  const read = await runMode("dry-run", "read");
  const write = await runMode("dry-run", "write");
  assert.equal(read.executions, 1);
  assert.equal(write.executions, 0);
  assert.equal(write.approvals, 0);
  assert.ok(write.result.steps.some(step => step.status === "preview"));
});

test("drive mode preserves explicit approval before write execution", async () => {
  const result = await runMode("drive", "write");
  assert.equal(result.approvals, 1);
  assert.equal(result.executions, 1);
});

test("invalid mode fails closed", async () => {
  const result = await runMode("unexpected-mode", "read");
  assert.equal(result.executions, 0);
  assert.ok(result.result.steps.some(step => step.status === "guided"));
});
