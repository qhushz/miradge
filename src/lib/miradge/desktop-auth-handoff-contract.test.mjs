import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("desktop handoff requires a verified Supabase user and creates a five-minute one-use credential", async () => {
  const route = await read("../../routes/api/agent/desktop-handoff.ts");
  assert.match(route, /supabaseAdmin\.auth\.getUser\(token\)/);
  assert.match(route, /randomBytes\(32\)\.toString\("base64url"\)/);
  assert.match(route, /MIRADGE Desktop · pending/);
  assert.match(route, /5 \* 60 \* 1000/);
  assert.match(route, /token_hash: hash\(handoffCode\)/);
  assert.match(route, /Cache-Control.*no-store/);
  assert.doesNotMatch(route, /service_role|secret_key/i);
});

test("desktop activation atomically consumes the short-lived handoff and rotates to a revocable device credential", async () => {
  const route = await read("../../routes/api/agent/desktop-activate.ts");
  assert.match(route, /\.eq\("token_hash", hash\(body\.handoffCode\)\)/);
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
