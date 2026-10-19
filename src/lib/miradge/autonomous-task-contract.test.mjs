import assert from "node:assert/strict";
import test from "node:test";

import {
  autonomousRetryDelaySeconds,
  isSupportedAutonomousTaskType,
  shouldRetryAutonomousTask,
} from "./autonomous-task-contract.ts";

test("accepts only task types with registered server-side executors", () => {
  assert.equal(isSupportedAutonomousTaskType("ai_task"), true);
  assert.equal(isSupportedAutonomousTaskType("deep_research"), true);
  assert.equal(isSupportedAutonomousTaskType("browser"), false);
  assert.equal(isSupportedAutonomousTaskType("desktop"), false);
  assert.equal(isSupportedAutonomousTaskType("gmail_send"), false);
  assert.equal(isSupportedAutonomousTaskType(null), false);
});

test("uses bounded exponential retry delay", () => {
  assert.equal(autonomousRetryDelaySeconds(1), 15);
  assert.equal(autonomousRetryDelaySeconds(2), 30);
  assert.equal(autonomousRetryDelaySeconds(3), 60);
  assert.equal(autonomousRetryDelaySeconds(6), 480);
  assert.equal(autonomousRetryDelaySeconds(7), 480);
  assert.throws(() => autonomousRetryDelaySeconds(0), /positive integer/);
});

test("stops on permanent errors and after the configured retry budget", () => {
  assert.equal(shouldRetryAutonomousTask({ attemptCount: 1, maxRetries: 3, permanentFailure: false }), true);
  assert.equal(shouldRetryAutonomousTask({ attemptCount: 3, maxRetries: 3, permanentFailure: false }), true);
  assert.equal(shouldRetryAutonomousTask({ attemptCount: 4, maxRetries: 3, permanentFailure: false }), false);
  assert.equal(shouldRetryAutonomousTask({ attemptCount: 1, maxRetries: 3, permanentFailure: true }), false);
  assert.equal(shouldRetryAutonomousTask({ attemptCount: 1, maxRetries: -1, permanentFailure: false }), false);
});
