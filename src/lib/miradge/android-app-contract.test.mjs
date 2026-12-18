import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

const read = (p) => readFile(new URL(p, import.meta.url), "utf8");

test("composer offers Agent only inside the Android app and drives the native bridge", async () => {
  const chat = await read("../../components/miradge/Chat.tsx");
  assert.match(chat, /phoneApp \? \["chat", "cowork", "agent"\]/);
  assert.match(chat, /MiradgeAndroid/);
  assert.match(chat, /bridge\.startAgent\(goal\)/);
  assert.match(chat, /bridge\.setToken/);
  assert.doesNotMatch(chat, /mode: chatMode,/, "agent mode must never be sent to /api/chat");
});

test("agent page links only the public downloads repo for the APK", async () => {
  const page = await read("../../routes/agent.tsx");
  assert.match(page, /android-apk\.json/);
  assert.match(page, /Download for Android/);
  assert.match(page, /miradge-downloads\/releases\/download\/.*\.apk|endsWith\(".apk"\)/s);
});

test("android bridge only trusts miradge.in and never exposes passwords", async () => {
  const main = await read("../../../android/app/src/main/java/com/miradge/agent/MainActivity.kt");
  assert.match(main, /startsWith\("https:\/\/miradge\.in\/"\)/);
  const svc = await read("../../../android/app/src/main/java/com/miradge/agent/MiradgeAccessibilityService.kt");
  assert.match(svc, /isPassword/);
  assert.match(svc, /refused: password field/);
  assert.match(svc, /PhoneIntents\.isSensitive/);
});
