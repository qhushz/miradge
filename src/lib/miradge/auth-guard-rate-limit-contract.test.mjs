import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

test("Auth attempt limiter does not rely on caller-controlled device IDs", async () => {
  const route = await readFile(new URL("../../routes/api/auth-guard.ts", import.meta.url), "utf8");
  assert.match(route, /request\.headers\.get\("x-real-ip"\)/);
  assert.match(route, /hash\(\x60\$\{email\}\\\|\$\{sourceIp\}\x60\)/);
  assert.doesNotMatch(route, /headers\.get\("x-miradge-device"\)/);
  assert.match(route, /consume_auth_attempt_quota/);
  assert.match(route, /MAX_ATTEMPTS = 5/);
  assert.match(route, /WINDOW_SECONDS = 120/);
});
