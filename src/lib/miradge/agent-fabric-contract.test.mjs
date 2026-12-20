import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const migration = read("../../../supabase/migrations/20261218150000_miradge_cross_device_fabric.sql");
const fabric = read("../../routes/api/agent/fabric.ts");
const tasks = read("../../routes/api/agent/tasks.ts");
const desktop = read("../../routes/api/agent/desktop-activate.ts");
const pairing = read("../../routes/api/agent/pair.ts");
const phoneAgent = read("../../../android/app/src/main/java/com/miradge/agent/PhoneAgent.kt");
const phoneStep = read("../../routes/api/agent/phone-step.ts");
const phoneSafety = read("./phone-agent.ts");

test("cross-device schema stores platform, capabilities and a target device", () => {
  assert.match(migration, /agent_devices[\s\S]*platform TEXT/);
  assert.match(migration, /capabilities JSONB/);
  assert.match(migration, /agent_tasks[\s\S]*target_device_id UUID/);
  assert.match(migration, /name = 'MIRADGE Desktop'/);
  assert.match(migration, /name = 'MIRADGE Agent'/);
});

test("fabric endpoint authenticates the owner and checks device online/platform compatibility", () => {
  assert.match(fabric, /supabaseAdmin\.auth\.getUser/);
  assert.match(fabric, /eq\("user_id", uid\)/);
  assert.match(fabric, /now - seen < 90_000/);
  assert.match(fabric, /!device\.revoked_at/);
  assert.doesNotMatch(fabric, /\.is\("revoked_at", null\)/);
  assert.match(fabric, /platform === "chrome" && task\.kind === "browser"/);
  assert.match(fabric, /platform === "desktop" && \["desktop", "code"\]/);
  assert.match(fabric, /platform === "android" && task\.kind === "desktop"/);
  assert.match(fabric, /Only a pending task compatible with the selected device/);
  assert.match(fabric, /target_device_id: device\.id/);
});

test("paired executors only receive unassigned or specifically targeted tasks", () => {
  assert.match(tasks, /target_device_id\.is\.null,target_device_id\.eq\." \+ auth\.deviceId/);
  assert.match(tasks, /currentTask\?\.target_device_id && currentTask\.target_device_id !== auth\.deviceId/);
});

test("Windows desktop and Chrome pairing register their platform", () => {
  assert.match(desktop, /platform: "desktop"/);
  assert.match(pairing, /platform,/);
});

test("Android pairs as a distinct executor, polls only assigned work, and preserves the user session for reasoning", () => {
  assert.match(phoneAgent, /platform.*android/);
  assert.match(phoneAgent, /X-MIRADGE-AGENT-TOKEN/);
  assert.match(phoneAgent, /targetPlatform.*android/);
  assert.match(phoneAgent, /put\("deviceId", Prefs\.fabricDeviceId/);
  assert.match(phoneStep, /instructions\.dispatch\?\.targetPlatform === "android"/);
  assert.match(phoneStep, /executorDeviceId/);
  // A paired phone may start a task its owner spoke to it, bound to that phone (target_device_id), so the app works with the sign-in token expired or the app closed.
  assert.match(phoneStep, /\.\.\.\(auth\.deviceId \? \{ target_device_id: auth\.deviceId \} : \{\}\)/);
  assert.match(phoneStep, /task\.target_device_id === auth\.deviceId/);
  assert.match(phoneSafety, /share\|call\|dial\|phone/);
});
