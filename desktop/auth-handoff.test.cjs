const test = require("node:test");
const assert = require("node:assert/strict");
const { createAuthState, createPkceVerifier, createPkceChallenge, buildDesktopSignInUrl, parseDesktopAuthCallback, matchesAuthState } = require("./auth-handoff.cjs");

test("desktop sign-in state is cryptographically random and accepted only for official MIRADGE HTTPS origins", () => {
  const a = createAuthState();
  const b = createAuthState();
  assert.match(a, /^[A-Za-z0-9_-]{40,64}$/);
  assert.notEqual(a, b);
  const verifier = createPkceVerifier();
  const challenge = createPkceChallenge(verifier);
  assert.match(verifier, /^[A-Za-z0-9_-]{43}$/);
  assert.match(challenge, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(createPkceChallenge(verifier), challenge);
  assert.throws(() => createPkceChallenge("short"), /PKCE verifier/);
  const url = new URL(buildDesktopSignInUrl("https://www.miradge.in", a, challenge));
  assert.equal(url.origin, "https://www.miradge.in");
  assert.equal(url.pathname, "/auth");
  assert.equal(url.searchParams.get("desktop"), "1");
  assert.equal(url.searchParams.get("state"), a);
  assert.equal(url.searchParams.get("challenge"), challenge);
  assert.throws(() => buildDesktopSignInUrl("https://evil.example", a, challenge), /official HTTPS website/);
  assert.throws(() => buildDesktopSignInUrl("https://www.miradge.in", a, "invalid"), /PKCE challenge/);
});

test("desktop callback accepts only the exact custom scheme and validates state and one-time code shape", () => {
  const state = createAuthState();
  const handoff = createAuthState();
  const parsed = parseDesktopAuthCallback("miradge://auth/callback?state=" + state + "&handoff=" + handoff);
  assert.deepEqual(parsed, { state, handoffCode: handoff });
  assert.equal(parseDesktopAuthCallback("https://miradge.in/auth/callback?state=" + state + "&handoff=" + handoff), null);
  assert.equal(parseDesktopAuthCallback("miradge://evil/callback?state=" + state + "&handoff=" + handoff), null);
  assert.equal(parseDesktopAuthCallback("miradge://auth/other?state=" + state + "&handoff=" + handoff), null);
  assert.equal(parseDesktopAuthCallback("miradge://auth/callback?state=x&handoff=" + handoff), null);
});

test("desktop callback state comparison is timing-safe and rejects mismatches", () => {
  const state = createAuthState();
  assert.equal(matchesAuthState(state, state), true);
  assert.equal(matchesAuthState(state, createAuthState()), false);
  assert.equal(matchesAuthState(state, "short"), false);
  assert.equal(matchesAuthState(null, state), false);
});

test("main process registers each IPC channel only once", () => {
  const src = require("node:fs").readFileSync(require("node:path").join(__dirname, "main.cjs"), "utf8");
  const seen = new Map();
  for (const m of src.matchAll(/ipcMain\.handle\(\s*"([^"]+)"/g)) seen.set(m[1], (seen.get(m[1]) || 0) + 1);
  const dupes = [...seen].filter(([, n]) => n > 1).map(([c]) => c);
  assert.deepEqual(dupes, [], "duplicate ipcMain.handle channels crash Electron at startup");
});

test("desktop app always shows its window and never fails startup silently", () => {
  const src = require("node:fs").readFileSync(require("node:path").join(__dirname, "main.cjs"), "utf8");
  assert.match(src, /function showMainWindow\(/);
  assert.match(src, /windowRef\.once\("ready-to-show", reveal\)/);
  assert.match(src, /app\.on\("second-instance"[\s\S]{0,300}showMainWindow\(\)/, "clicking the icon again must show the window");
  for (const stage of ["local-agent", "local-ai", "models", "brain", "voice-router", "voice-worker", "window", "assistant", "tray"]) assert.match(src, new RegExp('guard\\("' + stage + '"'), stage);
  assert.match(src, /startup\.log/);
  assert.match(src, /process\.on\("uncaughtException"/);
});
