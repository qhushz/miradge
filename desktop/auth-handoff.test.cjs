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
