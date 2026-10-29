import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("Legacy user-data tables revoke anonymous SQL privileges without revoking authenticated access", async () => {
  const migration = await read("../../../supabase/migrations/20261029140000_miradge_revoke_anon_core_table_grants.sql");
  for (const table of ["agent_devices", "agent_tasks", "profiles", "projects", "subscriptions"]) {
    assert.ok(migration.includes("public." + table), "expected " + table + " in the revocation set");
  }
  assert.match(migration, /REVOKE ALL PRIVILEGES ON TABLE[\s\S]*FROM anon;/i);
  assert.doesNotMatch(migration, /FROM\s+(?:PUBLIC|authenticated|service_role)/i);
  assert.doesNotMatch(migration, /DROP POLICY|ALTER POLICY|DISABLE ROW LEVEL SECURITY/i);
});
