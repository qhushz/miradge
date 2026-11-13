const test = require("node:test");
const assert = require("node:assert/strict");
const { createCurrentProcessOutputHandler } = require("./agent-process-output.cjs");

test("ignores status output from a stopped or replaced agent process", () => {
  const original = {};
  let current = original;
  const received = [];
  const handle = createCurrentProcessOutputHandler(original, (child) => child === current, (chunk) => received.push(chunk));

  handle("MIRADGE_AGENT_STATUS:connected");
  current = {};
  handle("MIRADGE_AGENT_STATUS:connected");

  assert.deepEqual(received, ["MIRADGE_AGENT_STATUS:connected"]);
});
