import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("BYO chat mode is explicit and never silently falls back to platform chat", async () => {
  const route = await read("../../routes/api/chat.ts");
  assert.match(route, /body\.aiMode === "byo"/);
  assert.match(route, /BYO_ACCESS_REQUIRED/);
  assert.match(route, /BYO_RATE_LIMIT_UNAVAILABLE/);
  assert.match(route, /streamMiradgeWithUserKey\(byoAccess\.provider, byoAccess\.apiKey/);
  assert.match(route, /if \(byoAccess\.kind === "active"\)[\s\S]*?streamMiradgeWithUserKey/);
  assert.match(route, /BYO_PROVIDER_FAILED/);
});

test("Vault endpoints authenticate users and scope credential operations to that user", async () => {
  const keysRoute = await read("../../routes/api/vault.keys.ts");
  const verifyRoute = await read("../../routes/api/vault.verify.ts");
  const vault = await read("./vault.server.ts");

  assert.match(keysRoute, /authenticatedVaultUser\(request\)/);
  assert.match(keysRoute, /\.eq\("user_id", user\.id\)/);
  assert.match(keysRoute, /_user_id: user\.id/);
  assert.doesNotMatch(keysRoute, /select\([^\n]*api_key|select\([^\n]*secret/i);

  assert.match(verifyRoute, /authenticatedVaultUser\(request\)/);
  assert.match(verifyRoute, /consumeVaultVerifyRateLimit\(user\.id\)/);
  assert.match(verifyRoute, /rateAllowed === null/);
  assert.match(verifyRoute, /rateAllowed\)\s*\{/);
  assert.match(verifyRoute, /saveVerifiedVaultKey\(user\.id, body\.provider, apiKey\)/);

  assert.match(vault, /\.eq\("user_id", user\.id\)/);
  assert.match(vault, /_user_id: user\.id/);
  assert.match(vault, /miradge_vault_get_secret/);
});

test("Vault verification limiter migration denies direct client access and limits function execution to service role", async () => {
  const migration = await read("../../../supabase/migrations/20261027120000_miradge_vault_verify_rate_limit.sql");
  assert.match(migration, /enable row level security/i);
  assert.match(migration, /revoke all on table public\.miradge_vault_verify_limits from public, anon, authenticated/i);
  assert.match(migration, /security definer set search_path = ''/i);
  assert.match(migration, /revoke all on function public\.miradge_consume_vault_verify_rate\(uuid,integer\) from public, anon, authenticated/i);
  assert.match(migration, /grant execute on function public\.miradge_consume_vault_verify_rate\(uuid,integer\) to service_role/i);
  assert.match(migration, /greatest\(1, least\(coalesce\(_limit, 5\), 10\)\)/);
});
