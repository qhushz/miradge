import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
const read = (p) => readFile(new URL(p, import.meta.url), "utf8");

test("Council only uses the signed-in user's own vault keys, behind origin, auth and rate limits", async () => {
  const r = await read("../../routes/api/council.ts");
  const order = ["hasTrustedVaultOrigin(request)", "authenticatedVaultUser(request)", "consumeByoRateLimit(user.id)", "resolveByoAccessForUserId(user.id)"].map((x) => r.indexOf(x));
  assert.ok(order.every((i) => i >= 0) && order.every((v, i) => i === 0 || v > order[i - 1]), "origin -> auth -> rate limit -> vault");
  assert.match(r, /kind !== "active"/);                 // no BYO access, no platform fallback
  assert.doesNotMatch(r, /process\.env\.[A-Z_]*API_KEY/); // never touches platform provider keys
  assert.match(r, /Math\.min\(10,/);                    // capped at 10 agents
  assert.match(r, /slice\(0, 4000\)/);                  // prompt size cap
  // responses must never carry keys
  assert.doesNotMatch(r, /Response\.json\([^)]*apiKey/);
  assert.doesNotMatch(r, /console\.[a-z]+\([^)]*apiKey/);
});
