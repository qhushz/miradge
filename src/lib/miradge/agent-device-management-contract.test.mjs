import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("paired-device listing is authenticated, user-scoped, and never returns token hashes", async () => {
  const route = await read("../../routes/api/agent/pair.ts");
  assert.match(route, /GET: async/);
  assert.match(route, /userId\(request\)/);
  assert.match(route, /select\("id,name,platform,capabilities,created_at,last_seen_at,expires_at,revoked_at"\)/);
  assert.match(route, /\.eq\("user_id", uid\)/);
  assert.match(route, /Cache-Control.*no-store/);
  assert.doesNotMatch(route, /select\([^\n]*token_hash/i);
});

test("device revocation is scoped to the authenticated owner and active device", async () => {
  const route = await read("../../routes/api/agent/pair.ts");
  assert.match(route, /DELETE: async/);
  assert.match(route, /\.eq\("id", body\.deviceId\)[\s\S]*?\.eq\("user_id", uid\)[\s\S]*?\.is\("revoked_at", null\)/);
  assert.match(route, /Paired device not found or already revoked/);
});

test("agent pairing page lets the user review and explicitly revoke devices", async () => {
  const page = await read("../../routes/agent.tsx");
  assert.match(page, /Paired devices/);
  assert.match(page, /loadDevices/);
  assert.match(page, /revokeDevice/);
  assert.match(page, /window\.confirm\(/);
  assert.match(page, /Token values are never displayed/);
  assert.match(page, /Last seen:/);
});
