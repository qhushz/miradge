import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

test("device schedules hand a command to an online phone or PC and skip when offline", async () => {
  const cron = await readFile(new URL("../../routes/api/cron.ts", import.meta.url), "utf8");
  assert.match(cron, /schedule\.task_kind === "device"/);
  assert.match(cron, /< 90_000/);
  assert.match(cron, /was offline, so this run was skipped/);
  assert.match(cron, /target_device_id: device\.id/);
  assert.match(cron, /status: "pending"/);
  const block = cron.slice(cron.indexOf('schedule.task_kind === "device"'), cron.indexOf("const isResearch"));
  assert.doesNotMatch(block, /consumeScheduledCredits/);
  const ws = await readFile(new URL("../../routes/api/workspace.ts", import.meta.url), "utf8");
  assert.match(ws, /Choose the phone or the PC for a device schedule/);
  const sql = await readFile(new URL("../../../supabase/migrations/20261226170000_scheduled_device_tasks.sql", import.meta.url), "utf8");
  assert.match(sql, /'reminder', 'schedule', 'device'/);
});
