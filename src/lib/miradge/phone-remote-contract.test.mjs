import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

test("phone remote sends goal-only desktop tasks and can approve or cancel them", async () => {
  const src = await readFile(new URL("../../routes/remote.tsx", import.meta.url), "utf8");
  assert.match(src, /kind: "desktop"/);
  assert.match(src, /actions: \[\], goal:/);
  assert.match(src, /Authorization: "Bearer "/);
  assert.match(src, /status: "pending"|"pending" \| "cancelled"/);
  assert.match(src, /awaiting_user_approval/);
  assert.match(src, /SpeechRecognition/);
  assert.match(src, /window as any\)\.miradgeSend/);
  assert.doesNotMatch(src, /service[_-]?role|supabaseAdmin/i);
});
