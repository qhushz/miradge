import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("pg_net cannot be used directly by browser roles", async () => {
  const migration = await read("../../../supabase/migrations/20261029130000_miradge_pg_net_privilege_lockdown.sql");
  assert.match(migration, /revoke all privileges on schema net from public, anon, authenticated/i);
  assert.match(migration, /revoke all privileges on all functions in schema net from public, anon, authenticated/i);
  assert.match(migration, /revoke all privileges on all tables in schema net from public, anon, authenticated/i);
  assert.match(migration, /revoke all privileges on all sequences in schema net from public, anon, authenticated/i);
  assert.match(migration, /grant usage on schema net to service_role/i);
  assert.match(migration, /grant execute on all functions in schema net to service_role/i);
  assert.match(migration, /grant all privileges on all tables in schema net to service_role/i);
  assert.match(migration, /grant all privileges on all sequences in schema net to service_role/i);
});
