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
