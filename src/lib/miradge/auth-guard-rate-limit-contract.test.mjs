import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

test("Auth attempt limiter does not rely on caller-controlled device IDs", async () => {
  const route = await readFile(new URL("../../routes/api/auth-guard.ts", import.meta.url), "utf8");
  assert.ok(route.includes('request.headers.get("x-real-ip")'));
  assert.ok(route.includes('hash(`${email}|${sourceIp}`)'));
  assert.ok(!route.includes('headers.get("x-miradge-device")'));
  assert.ok(route.includes("consume_auth_attempt_quota"));
  assert.ok(route.includes("MAX_ATTEMPTS = 5"));
  assert.ok(route.includes("WINDOW_SECONDS = 120"));
});
