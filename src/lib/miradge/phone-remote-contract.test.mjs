import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

test("phone remote routes goal-only tasks to a selected paired desktop and can approve or cancel them", async () => {
  const src = await readFile(new URL("../../routes/remote.tsx", import.meta.url), "utf8");
  assert.match(src, /fetch\("\/api\/agent\/fabric"/);
  assert.match(src, /goal: clean\.slice/);
  assert.match(src, /targetDeviceId: target\.id/);
  assert.doesNotMatch(src, /fetch\("\/api\/agent\/tasks",\s*\{\s*method: "POST"/);
  assert.match(src, /Authorization: "Bearer "/);
  assert.match(src, /status: "pending"|"pending" \| "cancelled"/);
  assert.match(src, /awaiting_user_approval/);
  assert.match(src, /SpeechRecognition/);
  assert.match(src, /window as any\)\.miradgeSend/);
  assert.doesNotMatch(src, /service[_-]?role|supabaseAdmin/i);
});

import { readFile as __rf } from "node:fs/promises";
test("remote page subscribes to live task changes and the migration publishes agent_tasks", async () => {
  const remote = await __rf(new URL("../../routes/remote.tsx", import.meta.url), "utf8");
  assert.match(remote, /postgres_changes/);
  assert.match(remote, /table: "agent_tasks"/);
  const sql = await __rf(new URL("../../../supabase/migrations/20261219120000_agent_tasks_realtime.sql", import.meta.url), "utf8");
  assert.match(sql, /ADD TABLE public\.agent_tasks/);
});

test("tasks can only target the same user's devices at the database level", async () => {
  const sql = await __rf(new URL("../../../supabase/migrations/20261219121000_agent_tasks_target_owner_guard.sql", import.meta.url), "utf8");
  assert.match(sql, /d\.user_id = NEW\.user_id/);
  assert.match(sql, /SET search_path = public, pg_temp/);
  assert.match(sql, /REVOKE ALL ON FUNCTION/);
});
