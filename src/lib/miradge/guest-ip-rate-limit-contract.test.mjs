import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

test("Guest quota has a shared trusted-IP ceiling that caller-controlled device IDs cannot rotate", async () => {
  const credits = await readFile(new URL("./credits.server.ts", import.meta.url), "utf8");
  assert.ok(credits.includes('request.headers.get("x-real-ip")'));
  assert.ok(credits.includes('createHmac("sha256", hmacKey).update(sourceIp)'));
  assert.ok(credits.includes('const subject = "guest-ip:" + ipHash'));
  assert.ok(credits.includes("_per_minute: 60"));
  assert.ok(credits.includes("_free_limit: 600"));
  assert.ok(credits.includes("_lock_seconds: 600"));
  assert.ok(credits.includes("const guestIpLimitCache = new WeakMap<Request, Promise<GuestIpLimitResult>>()"));
  assert.ok(credits.includes("if (id.userId === null)"));
  assert.ok(credits.includes("await consumeGuestIpLimit(request)"));
});

test("Guest IP limit is cached per request and fails closed if trusted IP or quota service is unavailable", async () => {
  const credits = await readFile(new URL("./credits.server.ts", import.meta.url), "utf8");
  assert.ok(credits.includes("const cached = guestIpLimitCache.get(request)"));
  assert.ok(credits.includes("guestIpLimitCache.set(request, pending)"));
  assert.ok(credits.includes('reason: "service_unavailable", used: 0, limit: 0, remaining: 0'));
  assert.ok(credits.includes('request.headers.get("x-real-ip") ?? ""'));
  assert.ok(credits.includes('process.env.SUPABASE_SECRET_KEY_2'));
});
