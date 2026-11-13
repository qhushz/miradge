const crypto = require("node:crypto");

const AUTH_SCHEME = "miradge:";
const AUTH_HOST = "auth";
const AUTH_PATH = "/callback";

function createAuthState() {
  return crypto.randomBytes(32).toString("base64url");
}

function createPkceVerifier() {
  return crypto.randomBytes(32).toString("base64url");
}

function createPkceChallenge(verifier) {
  if (typeof verifier !== "string" || !/^[A-Za-z0-9_-]{40,64}$/.test(verifier)) {
    throw new Error("Invalid desktop PKCE verifier.");
  }
  return crypto.createHash("sha256").update(verifier).digest("base64url");
}

function buildDesktopSignInUrl(baseUrl, state, challenge) {
  const url = new URL("/auth", baseUrl);
  if (url.protocol !== "https:" || !["miradge.in", "www.miradge.in"].includes(url.hostname)) {
    throw new Error("MIRADGE sign-in must use the official HTTPS website.");
  }
  if (typeof state !== "string" || !/^[A-Za-z0-9_-]{40,64}$/.test(state)) {
    throw new Error("Invalid desktop sign-in state.");
  }
  if (typeof challenge !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(challenge)) {
    throw new Error("Invalid desktop PKCE challenge.");
  }
  url.searchParams.set("desktop", "1");
  url.searchParams.set("state", state);
  url.searchParams.set("challenge", challenge);
  return url.toString();
}

function parseDesktopAuthCallback(rawUrl) {
  let url;
  try { url = new URL(String(rawUrl)); } catch { return null; }
  if (url.protocol !== AUTH_SCHEME || url.hostname !== AUTH_HOST || url.pathname !== AUTH_PATH) return null;
  const state = url.searchParams.get("state") || "";
  const handoffCode = url.searchParams.get("handoff") || "";
  if (!/^[A-Za-z0-9_-]{40,64}$/.test(state) || !/^[A-Za-z0-9_-]{32,128}$/.test(handoffCode)) return null;
  return { state, handoffCode };
}

function matchesAuthState(expected, received) {
  if (typeof expected !== "string" || typeof received !== "string") return false;
  const left = Buffer.from(expected);
  const right = Buffer.from(received);
  return left.length === right.length && left.length >= 40 && crypto.timingSafeEqual(left, right);
}

module.exports = { AUTH_SCHEME, createAuthState, createPkceVerifier, createPkceChallenge, buildDesktopSignInUrl, parseDesktopAuthCallback, matchesAuthState };
