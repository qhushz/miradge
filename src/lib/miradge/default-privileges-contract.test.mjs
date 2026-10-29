import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("Future postgres-owned public tables and functions do not receive anonymous/browser grants by default", async () => {
  const migration = await read("../../../supabase/migrations/20261029150000_miradge_secure_public_default_privileges.sql");
  assert.match(migration, /ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public\s+REVOKE ALL PRIVILEGES ON TABLES FROM anon/i);
  assert.match(migration, /ALTER DEFAULT PRIVILEGES FOR ROLE postgres\s+REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC/i);
  assert.match(migration, /ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public\s+REVOKE EXECUTE ON FUNCTIONS FROM anon, authenticated/i);
  assert.doesNotMatch(migration, /REVOKE ALL PRIVILEGES ON TABLES FROM authenticated/i);
});
