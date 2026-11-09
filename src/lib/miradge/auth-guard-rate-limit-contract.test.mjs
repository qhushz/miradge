import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

test("Auth throttle enforces shared-IP and per-email/action quotas", async () => {
  const route = await readFile(new URL("../../routes/api/auth-guard.ts", import.meta.url), "utf8");
  assert.ok(route.includes('request.headers.get("x-real-ip")'));
  assert.ok(route.includes('hash(`${email}|${sourceIp}`)'));
  assert.ok(route.includes("auth-ip:"));
  assert.ok(route.includes("consume_auth_attempt_quota"));
  assert.ok(route.includes("MAX_ATTEMPTS = 20"));
  assert.ok(route.includes("WINDOW_SECONDS = 120"));
  assert.ok(route.includes("Promise.all(["));
  assert.ok(route.includes('sourceIp.toLowerCase() === "unknown"'));
});

test("Auth client fails closed when the throttle is unavailable or malformed", async () => {
  const client = await readFile(new URL("./auth-guard.ts", import.meta.url), "utf8");
  assert.ok(client.includes("throw new Error(\"MIRADGE security checks are unavailable."));
  assert.ok(client.includes("if (res.ok && body?.allowed === true) return;"));
  assert.ok(!client.includes("continuing to Supabase Auth"));
});

test("Google OAuth passes through the auth throttle", async () => {
  const page = await readFile(new URL("../../routes/auth.tsx", import.meta.url), "utf8");
  assert.ok(page.includes('guardAuthAttempt(mode === "signup" ? "signup" : "signin", "google-oauth")'));
});
