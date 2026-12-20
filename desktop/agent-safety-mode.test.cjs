"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { EXECUTION_MODES, normalizeExecutionMode, gateToolExecution } = require("./agent-safety-mode.cjs");

test("exposes the three supported execution modes", () => {
  assert.deepEqual(EXECUTION_MODES, ["drive", "dry-run", "guide"]);
});

test("unknown modes fail closed to guide", () => {
  assert.equal(normalizeExecutionMode("turbo"), "guide");
  assert.equal(normalizeExecutionMode(null), "guide");
});

test("guide mode blocks reads and writes", () => {
  assert.equal(gateToolExecution("guide", "read").allowed, false);
  assert.equal(gateToolExecution("guide", "write").status, "guided");
});

test("dry-run permits read-only tools but blocks state changes", () => {
  assert.equal(gateToolExecution("dry-run", "read").allowed, true);
  assert.equal(gateToolExecution("dry-run", "write").status, "preview");
});

test("drive mode preserves the existing approval flow for writes", () => {
  assert.equal(gateToolExecution("drive", "read").allowed, true);
  assert.equal(gateToolExecution("drive", "write").allowed, true);
});
