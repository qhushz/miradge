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

test("phone agent can see the screen: screenshot permission, capture and prompt", async () => {
  const dir = "../../../android/app/src/main/";
  const cfg = await read(dir + "res/xml/accessibility_service_config.xml");
  assert.match(cfg, /canTakeScreenshot="true"/);
  const svc = await read(dir + "java/com/miradge/agent/MiradgeAccessibilityService.kt");
  assert.match(svc, /takeScreenshot\(/);
  assert.match(svc, /data:image\/jpeg;base64,/);
  const agent = await read(dir + "java/com/miradge/agent/PhoneAgent.kt");
  assert.match(agent, /screenshotData/);
  assert.match(agent, /pwd/, "never send a screenshot while a password field is showing");
  const prompt = await read("./phone-agent.ts");
  assert.match(prompt, /screenshot is attached/);
});

test("app sign-in: Google/email in the browser, back to the app through a one-time PKCE handoff", async () => {
  const dir = "../../../android/app/src/main/";
  const manifest = await read(dir + "AndroidManifest.xml");
  assert.match(manifest, /android:scheme="miradgeapp"/);
  const main = await read(dir + "java/com/miradge/agent/MainActivity.kt");
  assert.match(main, /signInInBrowser/);
  assert.match(main, /data\.getQueryParameter\("state"\) != state/);
  assert.match(main, /SHA-256/);
  const auth = await read("../../routes/auth.tsx");
  assert.match(auth, /signInInBrowser/);
  const handoff = await read("../../routes/api/agent/app-handoff.ts");
  assert.match(handoff, /email_confirmed_at/);
  assert.match(handoff, /MIRADGE Android · pending/);
  const session = await read("../../routes/api/agent/app-session.ts");
  assert.match(session, /\.delete\(\)/, "handoff must be single use");
  assert.match(session, /generateLink/);
  assert.doesNotMatch(session, /refresh_token|access_token/);
  const callback = await read("../../routes/auth/callback.tsx");
  assert.match(callback, /app=android/);
});

test("android orb uses the MIRADGE mark, light mode is not force-darkened, service state is detected", async () => {
  const dir = "../../../android/app/src/main/";
  const svc = await read(dir + "java/com/miradge/agent/MiradgeAccessibilityService.kt");
  assert.match(svc, /ic_orb_mark/);
  assert.match(svc, /enabledInSettings/);
  assert.match(svc, /"en-IN"/);
  await read(dir + "res/drawable/ic_orb_mark.xml");
  const main = await read(dir + "java/com/miradge/agent/MainActivity.kt");
  assert.match(main, /isAlgorithmicDarkeningAllowed = false/);
  assert.match(main, /FORCE_DARK_OFF/);
});

test("always listening with a wake word, live step captions, diagnostics and MIUI fix flow", async () => {
  const dir = "../../../android/app/src/main/";
  const svc = await read(dir + "java/com/miradge/agent/MiradgeAccessibilityService.kt");
  assert.match(svc, /wakeWord/);
  assert.match(svc, /setAlwaysListening/);
  assert.match(svc, /fun showStep/);
  assert.match(svc, /if \(instance === this\) instance = null/);
  const main = await read(dir + "java/com/miradge/agent/MainActivity.kt");
  assert.match(main, /AutoStartManagementActivity/);
  const styles = await read(dir + "res/values-v29/styles.xml");
  assert.match(styles, /forceDarkAllowed">false/);
  const side = await read("../../components/miradge/Sidebar.tsx");
  assert.match(side, /MiradgeAndroid/);
});

test("app reaches the phone-control service through a heartbeat and keyed broadcasts when it is in another process", async () => {
  const dir = "../../../android/app/src/main/java/com/miradge/agent/";
  const agent = await read(dir + "PhoneAgent.kt");
  assert.match(agent, /object Link/);
  assert.match(agent, /heartbeat/);
  const svc = await read(dir + "MiradgeAccessibilityService.kt");
  assert.match(svc, /RECEIVER_NOT_EXPORTED/);
  assert.match(svc, /getStringExtra\("key"\) != Link\.key/);
  const main = await read(dir + "MainActivity.kt");
  assert.match(main, /serviceReachable/);
});

test("phone polls for tasks sent from the PC with its own device token", async () => {
  const poller = await read("../../../android/app/src/main/java/com/miradge/agent/MeshPoller.kt");
  assert.match(poller, /target=phone/);
  assert.match(poller, /MIRADGE Phone/);
  const agent = await read("../../../android/app/src/main/java/com/miradge/agent/PhoneAgent.kt");
  assert.match(agent, /meshTaskId/);
});

test("spoken PC commands go to the PC with the phone's own token, not through the open page", async () => {
  const svc = await read("../../../android/app/src/main/java/com/miradge/agent/MiradgeAccessibilityService.kt");
  assert.match(svc, /MeshPoller\.sendToPc\(this, a\.goal\)/);
  const poller = await read("../../../android/app/src/main/java/com/miradge/agent/MeshPoller.kt");
  assert.match(poller, /fun sendToPc/);
  assert.match(poller, /put\("target", "pc"\)/);
});
