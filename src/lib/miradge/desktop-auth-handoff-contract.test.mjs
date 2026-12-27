import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("desktop handoff requires a verified Supabase user and creates a five-minute one-use credential", async () => {
  const route = await read("../../routes/api/agent/desktop-handoff.ts");
  assert.match(route, /supabaseAdmin\.auth\.getUser\(token\)/);
  assert.match(route, /auth\.mfa\.listFactors\(\)/);
  assert.match(route, /claims\.aal/);
  assert.match(route, /email_confirmed_at/);
  assert.match(route, /randomBytes\(32\)\.toString\("base64url"\)/);
  assert.match(route, /MIRADGE Desktop · pending/);
  assert.match(route, /5 \* 60 \* 1000/);
  assert.match(route, /const codeChallenge/);
  assert.match(route, /hash\(`\$\{handoffCode\}\.\$\{codeChallenge\}`\)/);
  assert.match(route, /Cache-Control.*no-store/);
  assert.doesNotMatch(route, /service_role|secret_key/i);
});

test("desktop activation atomically consumes the short-lived handoff and rotates to a revocable device credential", async () => {
  const route = await read("../../routes/api/agent/desktop-activate.ts");
  assert.match(route, /payload\.verifier/);
  assert.match(route, /payload\.handoffCode/);
  assert.match(route, /createHash\("sha256"\)/);
  assert.match(route, /\.eq\("token_hash", hash\(`\$\{payload\.handoffCode\}\.\$\{codeChallenge\}`\)\)/);
  assert.match(route, /\.eq\("name", "MIRADGE Desktop · pending"\)/);
  assert.match(route, /\.is\("revoked_at", null\)/);
  assert.match(route, /\.gt\("expires_at", now\.toISOString\(\)\)/);
  assert.match(route, /token_hash: hash\(permanentToken\)/);
  assert.match(route, /30 \* 24 \* 60 \* 60 \* 1000/);
  assert.match(route, /Desktop authorization was already used or has expired/);
});

test("desktop sign-out revokes the current device credential server-side", async () => {
  const route = await read("../../routes/api/agent/desktop-revoke.ts");
  assert.match(route, /\.eq\("token_hash", hash\(raw\)\)/);
  assert.match(route, /\.eq\("name", "MIRADGE Desktop"\)/);
  assert.match(route, /\.is\("revoked_at", null\)/);
  assert.match(route, /revoked_at: new Date\(\)\.toISOString\(\)/);
});

test("agent task and step receivers reject unactivated desktop handoff codes", async () => {
  const tasks = await read("../../routes/api/agent/tasks.ts");
  const step = await read("../../routes/api/agent/step.ts");
  assert.match(tasks, /MIRADGE Desktop · pending/);
  assert.match(step, /MIRADGE Desktop · pending/);
});

test("desktop reuses the website's Google, password, and MFA login before returning to the app", async () => {
  const auth = await read("../../routes/auth.tsx");
  const callback = await read("../../routes/auth/callback.tsx");
  const desktop = await read("../../routes/auth/desktop.tsx");
  assert.match(auth, /signInWithPassword/);
  assert.match(auth, /signInWithOAuth/);
  assert.match(auth, /provider: "google"/);
  assert.match(auth, /completeMfaOrEnter/);
  assert.match(auth, /factors\?\.phone\?\.find/);
  assert.match(auth, /item\.status === "verified"/);
  assert.match(auth, /desktopSignIn/);
  assert.match(auth, /auth\/desktop\?state=/);
  assert.match(auth, /desktopChallenge/);
  assert.match(auth, /challenge=/);
  assert.match(callback, /exchangeCodeForSession/);
  assert.ok(callback.includes("auth\\/desktop") && callback.includes("challenge="), "OAuth callback must allow only the validated desktop handoff path and PKCE challenge");
  assert.match(desktop, /supabase\.auth\.getSession/);
  assert.match(desktop, /api\/agent\/desktop-handoff/);
  assert.match(desktop, /JSON\.stringify\(forApp \? \{ codeChallenge, state \} : \{ codeChallenge \}\)/);
  assert.match(desktop, /mfa\.challenge/);
  assert.match(desktop, /mfa\.verify/);
  assert.match(desktop, /factors\?\.phone\?\.find/);
  assert.match(desktop, /miradge:\/\/auth\/callback/);
});

test("desktop renderer has no manual pairing-token input and exposes account sign-in/out", async () => {
  const html = await read("../../../desktop/index.html");
  const preload = await read("../../../desktop/preload.cjs");
  const main = await read("../../../desktop/main.cjs");
  assert.match(html, /id="signIn"/);
  assert.match(html, /id="signOut"/);
  assert.doesNotMatch(html, /id="token"|id="pair"|openPairing|clearPairing/);
  assert.match(preload, /signIn: \(\) => ipcRenderer\.invoke\("agent:signIn"\)/);
  assert.match(preload, /signOut: \(\) => ipcRenderer\.invoke\("agent:signOut"\)/);
  assert.match(main, /setAsDefaultProtocolClient\("miradge"\)/);
  assert.match(main, /safeStorage\.encryptString\(state\)/);
  assert.match(main, /createPkceVerifier\(\)/);
  assert.match(main, /createPkceChallenge\(verifier\)/);
  assert.match(main, /handoffCode: callback\.handoffCode, verifier/);
  assert.match(main, /createPkceVerifier\(\)/);
  assert.match(main, /createPkceChallenge\(verifier\)/);
  assert.match(main, /handoffCode: callback\.handoffCode, verifier/);
  assert.match(main, /matchesAuthState\(expected, callback\.state\)/);
  assert.match(main, /desktop-activate/);
  assert.match(main, /desktop-revoke/);
});

test("the Google callback keeps the desktop/app handoff query string with a full page load", async () => {
  const { readFile } = await import("node:fs/promises");
  const cb = await readFile(new URL("../../routes/auth/callback.tsx", import.meta.url), "utf8");
  assert.match(cb, /window\.location\.replace\(next\)/);
  assert.doesNotMatch(cb, /navigate\(\{ to: next, replace: true \} as never\);\n\s+return;/);
});

test("/auth renders an Outlet so /auth/callback and /auth/desktop actually run", async () => {
  const { readFile } = await import("node:fs/promises");
  const auth = await readFile(new URL("../../routes/auth.tsx", import.meta.url), "utf8");
  assert.match(auth, /<Outlet \/>/);
  assert.match(auth, /component: AuthLayout/);
});

test("the Windows app can sign in with a typed code, using the same one-time PKCE handoff", async () => {
  const main = await readFile(new URL("../../../desktop/main.cjs", import.meta.url), "utf8");
  assert.match(main, /async function startDesktopCodeSignIn/);
  assert.match(main, /kind: "desktop"/);
  assert.match(main, /\/api\/agent\/app-poll/);
  assert.match(main, /activateDesktop\(handoffCode, verifier\)/);
  const approve = await readFile(new URL("../../routes/api/agent/link-approve.ts", import.meta.url), "utf8");
  assert.match(approve, /MIRADGE Desktop · pending/);
  const poll = await readFile(new URL("../../routes/api/agent/app-poll.ts", import.meta.url), "utf8");
  assert.match(poll, /MIRADGE Desktop · pending/);
  const preload = await readFile(new URL("../../../desktop/preload.cjs", import.meta.url), "utf8");
  assert.match(preload, /signInCode/);
});
