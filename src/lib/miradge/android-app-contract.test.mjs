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
  assert.match(main, /it\.scheme == "https" && \(it\.host == "miradge\.in"/);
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
  assert.match(svc, /ic_orb_face/);
  assert.match(svc, /enabledInSettings/);
  assert.match(svc, /"en-IN"/);
  await read(dir + "res/drawable/ic_orb_face.xml");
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

test("Android Remote is the phone-to-PC control plane and dispatches only to an online paired Windows device", async () => {
  const remote = await read("../../routes/remote.tsx");
  const main = await read("../../../android/app/src/main/java/com/miradge/agent/MainActivity.kt");
  const complete = await read("../../routes/auth/app-complete.tsx");
  const phone = await read("../../../android/app/src/main/java/com/miradge/agent/PhoneAgent.kt");
  assert.ok(main.includes('REMOTE_URL = "https://www.miradge.in/remote"'));
  assert.ok(complete.includes('window.location.replace("/remote")'));
  assert.ok(remote.includes("(window as any).miradgeSend"));
  assert.match(remote, /setToken\(t \?\? ""\)/);
  assert.ok(remote.includes('fetch("/api/agent/fabric"'));
  assert.ok(remote.includes("targetDeviceId: target.id"));
  assert.match(phone, /startRemotePolling\(\)/);
  assert.match(phone, /targetPlatform.*android/);
});
test("Android agent credentials are protected by Android Keystore and migrate out of plaintext preferences", async () => {
  const phone = await read("../../../android/app/src/main/java/com/miradge/agent/PhoneAgent.kt");
  assert.match(phone, /AndroidKeyStore/);
  assert.match(phone, /AES\/GCM\/NoPadding/);
  assert.match(phone, /KeyGenParameterSpec/);
  assert.match(phone, /secure_token/);
  assert.match(phone, /secure_fabric_token/);
  assert.match(phone, /remove\(legacyKey\)/);
  assert.match(phone, /never fall back to writing credentials in plaintext/);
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

test("the JS bridge never reads the WebView from its own thread", async () => {
  const main = await read("../../../android/app/src/main/java/com/miradge/agent/MainActivity.kt");
  assert.doesNotMatch(main, /private fun trusted\(\) = \(web\.url/);
  assert.match(main, /@Volatile private var pageTrusted/);
  assert.match(main, /onPageStarted/);
});

test("recognizer chimes are muted while listening and restored afterwards", async () => {
  const quiet = await read("../../../android/app/src/main/java/com/miradge/agent/Quiet.kt");
  assert.match(quiet, /ADJUST_MUTE/);
  assert.match(quiet, /ADJUST_UNMUTE/);
  assert.match(quiet, /isMusicActive/);
  const svc = await read("../../../android/app/src/main/java/com/miradge/agent/MiradgeAccessibilityService.kt");
  assert.match(svc, /Quiet\.mute\(this\)/);
  assert.match(svc, /Quiet\.unmute\(this\)/);
});

test("phone agent uses the phone's device token and uploads a redacted support trace", async () => {
  const dir = "../../../android/app/src/main/java/com/miradge/agent/";
  const agent = await read(dir + "PhoneAgent.kt");
  assert.match(agent, /Prefs\.fabricToken\(service\)\?\.takeIf/);
  const diag = await read(dir + "Diag.kt");
  assert.match(diag, /api\/app-diag/);
  assert.doesNotMatch(diag, /Prefs\.token/);
  const route = await read("../../routes/api/app-diag.ts");
  assert.match(route, /\[redacted\]/);
  assert.match(route, />= 6/);
  const sql = await read("../../../supabase/migrations/20261220120000_app_diagnostics.sql");
  assert.match(sql, /ENABLE ROW LEVEL SECURITY/);
  assert.match(sql, /REVOKE ALL ON public\.app_diagnostics FROM PUBLIC, anon, authenticated/);
});

test("sign-in and reset emails open the app through verified app links", async () => {
  const manifest = await read("../../../android/app/src/main/AndroidManifest.xml");
  assert.match(manifest, /autoVerify="true"/);
  assert.match(manifest, /pathPrefix="\/auth\/callback"/);
  const links = JSON.parse(await read("../../../public/.well-known/assetlinks.json"));
  assert.equal(links[0].target.package_name, "com.miradge.agent");
  assert.match(links[0].target.sha256_cert_fingerprints[0], /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
  const auth = await read("../../routes/auth.tsx");
  assert.match(auth, /emailRedirectTo: `\$\{window\.location\.origin\}\/auth\/callback`|: `\$\{window\.location\.origin\}\/auth\/callback`/);
});

test("the APK is served from miradge.in with a package-archive type", async () => {
  const manifest = JSON.parse(await read("../../../public/downloads/android-apk.json"));
  assert.match(manifest.url, /^\/downloads\/MIRADGE-Android-[0-9.]+\.apk$/);
  const vercel = JSON.parse(await read("../../../vercel.json"));
  assert.ok(vercel.headers.some((h) => /apk/.test(h.source) && h.headers.some((x) => x.value === "application/vnd.android.package-archive")));
});

test("app sign-in finishes by polling, so it does not depend on the browser jumping back", async () => {
  const main = await read("../../../android/app/src/main/java/com/miradge/agent/MainActivity.kt");
  assert.match(main, /api\/agent\/app-poll/);
  assert.match(main, /private fun pollSignIn/);
  const poll = await read("../../routes/api/agent/app-poll.ts");
  assert.match(poll, /createHash\("sha256"\)\.update\(p\.verifier\)/);
  assert.match(poll, /capabilities: \{\}/);
  const handoff = await read("../../routes/api/agent/app-handoff.ts");
  assert.match(handoff, /pollState: statePoll/);
});

test("a Google sign-in started in the browser is never swallowed by the app link", async () => {
  const main = await read("../../../android/app/src/main/java/com/miradge/agent/MainActivity.kt");
  assert.match(main, /startsWith\("\/auth\/desktop"\)/);
  assert.match(main, /CATEGORY_APP_BROWSER/);
});

test("the app shows its version and sign-in state on screen and can send a report", async () => {
  const main = await read("../../../android/app/src/main/java/com/miradge/agent/MainActivity.kt");
  assert.match(main, /private fun refreshStatus/);
  assert.match(main, /Send to MIRADGE support/);
  const diag = await read("../../../android/app/src/main/java/com/miradge/agent/Diag.kt");
  assert.match(diag, /fun uploadNow/);
});

test("phone control shows a foreground notification so phones cannot silently kill it, and Google keeps a plain callback URL", async () => {
  const keep = await read("../../../android/app/src/main/java/com/miradge/agent/KeepAliveService.kt");
  assert.match(keep, /FOREGROUND_SERVICE_TYPE_SPECIAL_USE/);
  const svc = await read("../../../android/app/src/main/java/com/miradge/agent/MiradgeAccessibilityService.kt");
  assert.match(svc, /\n\s+KeepAliveService\.start\(this\)\n/);
  const auth = await read("../../routes/auth.tsx");
  assert.match(auth, /redirectTo: `\$\{window\.location\.origin\}\/auth\/callback`,/);
  assert.match(auth, /miradge-oauth-next/);
});

test("native calls use www.miradge.in: the apex answers POSTs with a 308 redirect that Android does not follow", async () => {
  for (const f of ["MainActivity.kt", "PhoneAgent.kt", "Diag.kt"]) {
    const src = await read("../../../android/app/src/main/java/com/miradge/agent/" + f);
    assert.doesNotMatch(src.replace(/\/\*[\s\S]*?\*\//g, ""), /"https:\/\/miradge\.in\//, f);
  }
});

test("code sign-in exists on the server, the site and the app without needing a browser jump-back", async () => {
  const main = await read("../../../android/app/src/main/java/com/miradge/agent/MainActivity.kt");
  assert.match(main, /private fun startCodeSignIn/);
  assert.match(main, /api\/agent\/link-start/);
  const { readFile } = await import("node:fs/promises");
  const approve = await readFile(new URL("../../routes/api/agent/link-approve.ts", import.meta.url), "utf8");
  assert.match(approve, /\.delete\(\)\.eq\("code", hash\(code\)\)/);
  assert.match(approve, /consume_auth_attempt_quota/);
  assert.match(approve, /listFactors/);
});

test("Android never sends PATCH (HttpURLConnection throws on it); the server accepts a POST override", async () => {
  const agent = await read("../../../android/app/src/main/java/com/miradge/agent/PhoneAgent.kt");
  assert.doesNotMatch(agent, /requestMethod = "PATCH"/);
  assert.match(agent, /X-HTTP-Method-Override/);
  const { readFile } = await import("node:fs/promises");
  const tasks = await readFile(new URL("../../routes/api/agent/tasks.ts", import.meta.url), "utf8");
  assert.match(tasks, /x-http-method-override/);
});

test("replies use the natural voice with a system-voice fallback, and hands-free listening is gated", async () => {
  const voice = await read("../../../android/app/src/main/java/com/miradge/agent/Voice.kt");
  assert.match(voice, /https:\/\/www\.miradge\.in\/api\/tts/);
  assert.match(voice, /object CommandGate/);
  assert.match(voice, /words\[0\] in verbs/);
  const svc = await read("../../../android/app/src/main/java/com/miradge/agent/MiradgeAccessibilityService.kt");
  assert.match(svc, /NaturalVoice\.speak\(this, text, onFail = \{ systemSay\(text\) \}/);
  assert.match(svc, /CommandGate\.looksLikeCommand\(text\)/);
  assert.match(svc, /always && Prefs\.handsFree/);
  const main = await read("../../../desktop/main.cjs");
  assert.match(main, /ipcMain\.handle\("voice:speakNatural"/);
  const notch = await read("../../../desktop/notch.html");
  assert.match(notch, /speakNatural/);
  assert.match(notch, /function systemSpeak/);
});

test("phone sends goals straight to the linked PC with its own device token", async () => {
  const dir = "../../../android/app/src/main/java/com/miradge/agent/";
  const link = await read(dir + "PcLink.kt");
  assert.match(link, /api\/agent\/fabric/);
  assert.match(link, /Prefs\.fabricToken/);
  assert.match(link, /platform"\) != "desktop"/);
  assert.match(link, /targetDeviceId/);
  const svc = await read(dir + "MiradgeAccessibilityService.kt");
  assert.match(svc, /PcLink\.send\(/);
  assert.doesNotMatch(svc, /MainActivity\.sendToPc/, "sending to the PC must not depend on the app window being open");
  const intents = await read(dir + "PhoneIntents.kt");
  assert.match(intents, /pcPhrase/);
});

test("phone and PC replies share the witty, honest Stark tone", async () => {
  const phone = await read("../../lib/miradge/phone-agent.ts");
  assert.match(phone, /dry, witty friend with a big heart/);
  assert.match(phone, /report honestly what really happened/);
  const personas = await read("../../../desktop/personas.cjs");
  assert.match(personas, /DEFAULT_PERSONA_ID = "stark"/);
});

test("phone treats 'back to home' style phrases as one Home press and never assumes success", async () => {
  const intents = await read("../../../android/app/src/main/java/com/miradge/agent/PhoneIntents.kt");
  assert.match(intents, /take me \|bring me \|return \|back/);
  assert.match(intents, /return PhoneAction\.Home/);
  const phone = await read("../../lib/miradge/phone-agent.ts");
  assert.match(phone, /Never say a goal is done on an assumption/);
});

test("listening watchdog restarts a recogniser that hangs on a partial sentence", async () => {
  const svc = await read("../../../android/app/src/main/java/com/miradge/agent/MiradgeAccessibilityService.kt");
  assert.match(svc, /private fun recognizerWatchdog\(\)/);
  assert.match(svc, /lastPartialAt/);
  assert.match(svc, /recognizer\?\.stopListening\(\)/);
  assert.match(svc, /recognizerWatchdog\(\); if \(instance != null\) main\.postDelayed\(this, 2000\)/);
  assert.match(svc, /ellipsize = android\.text\.TextUtils\.TruncateAt\.END/);
});

test("phone orb moves quietly: breathes while listening, pulses with a thin edge glow while working", async () => {
  const svc = await read("../../../android/app/src/main/java/com/miradge/agent/MiradgeAccessibilityService.kt");
  assert.match(svc, /private fun animateOrb\(mode: Int\)/);
  assert.match(svc, /glow\.show\(\)/);
  assert.match(svc, /ic_orb_face/);
});

test("file send: share sheet entry, private cloud route, device-token only, programs refused", async () => {
  const manifest = await read("../../../android/app/src/main/AndroidManifest.xml");
  assert.match(manifest, /ShareToPcActivity/);
  assert.match(manifest, /android.intent.action.SEND"/);
  const route = await read("../../routes/api/agent/transfer.ts");
  assert.match(route, /miradge-transfers/);
  assert.match(route, /token\.split\("\."\)\.length === 3\) return null/);
  assert.match(route, /BLOCKED_EXT/);
  assert.match(route, /createSignedUrl\(.*600\)/);
  const sql = await read("../../../supabase/migrations/20261229120000_file_transfers.sql");
  assert.match(sql, /public = false/);
  assert.match(sql, /ENABLE ROW LEVEL SECURITY/);
});

test("saying 'send the photo to my pc' becomes a share-to-MIRADGE job, and that share tap needs no extra approval", async () => {
  const intents = await read("../../../android/app/src/main/java/com/miradge/agent/PhoneIntents.kt");
  assert.match(intents, /fileSendPhrase/);
  assert.match(intents, /choose 'Send to my PC'/);
  const step = await read("../../routes/api/agent/phone-step.ts");
  assert.match(step, /isFileTap/);
});
