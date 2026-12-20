import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { deviceOwnsTask, withDeviceOwner, withoutDeviceOwner } from "./agent-device-lease.ts";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("task ownership is bound to the exact paired device", () => {
  const result = withDeviceOwner({ summary: "working" }, "device-a");
  assert.equal(deviceOwnsTask(result, "device-a"), true);
  assert.equal(deviceOwnsTask(result, "device-b"), false);
  assert.equal(deviceOwnsTask(result, null), false);
  assert.equal(deviceOwnsTask({}, "device-a"), false);
});

test("user approval clears the previous executor while preserving task state", () => {
  const result = withoutDeviceOwner({
    executorDeviceId: "old-device",
    pendingActions: [{ action: "click" }],
    billing: { coworkCharged: true },
  });
  assert.equal("executorDeviceId" in result, false);
  assert.deepEqual(result.pendingActions, [{ action: "click" }]);
  assert.deepEqual(result.billing, { coworkCharged: true });
});

test("task mutation and planner-step APIs enforce the paired-device owner", async () => {
  const tasks = await read("../../routes/api/agent/tasks.ts");
  const step = await read("../../routes/api/agent/step.ts");
  assert.ok(tasks.includes("deviceOwnsTask(currentResult, auth.deviceId)"));
  assert.ok(tasks.includes("body.heartbeat === true"));
  assert.ok(tasks.includes("leaseHeartbeatAt"));
  assert.ok(tasks.includes("Date.now() - 2 * 60 * 1000"));
  const worker = await read("../../../agent/src/index.ts");
  const extension = await read("../../../chrome-extension/service-worker.js");
  assert.ok(/heartbeat\\s*:\\s*true/.test(worker));
  assert.ok(/heartbeat\\s*:\\s*true/.test(extension));
  assert.ok(worker.includes("class TaskCancelledError"));
  assert.ok(worker.includes("await assertTaskActive(task.id)"), "desktop and code workers must check cancellation at safe checkpoints");
  assert.ok(worker.includes("cancelledTaskIds.has(task.id)"), "cancelled work must not be overwritten as failed");
  assert.ok(worker.includes("?.status)===409"), "a cancellation race during the final write must remain cancelled");
  assert.ok(worker.includes("await assertTaskActive(taskId)"), "long-running research must observe cancellation");
  assert.ok(extension.includes("MIRADGE_TASK_CANCELLED"));
  assert.ok(extension.includes("await assertTaskActive(base,token,task.id)"), "browser worker must check cancellation before each action");
  assert.ok(extension.includes("for (let i = 0; i < steps.length; i += 1) {\n    await assertTaskActive(base,token,task.id);"), "saved workflows must check cancellation between steps");
  assert.ok(extension.includes('saveStatus("Cancelled: "+task.title,task.id)'), "browser cancellation should be reported without marking the task failed");
  assert.ok(extension.includes("error?.status===409"), "a cancellation race during the final browser write must remain cancelled");
  assert.ok(tasks.includes("body.status === \"executing\" && currentStatus === \"executing\" && body.result === undefined"), "only duplicate bare claims should be rejected; same-owner progress updates carry a result");
  assert.ok(tasks.includes("currentStatus !== \"executing\""), "started_at must remain the original claim time during progress updates");
  assert.ok(tasks.includes('query.contains("result", { executorDeviceId: auth.deviceId })'));
  assert.ok(step.includes("deviceOwnsTask(taskResult, auth.deviceId)"));
  assert.ok(step.includes('contains("result", { executorDeviceId: auth.deviceId })'));
});
