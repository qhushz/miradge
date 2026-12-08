import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

const migrationRoot = new URL("../../../supabase/migrations/", import.meta.url);
const migrationFiles = (await readdir(migrationRoot)).filter(name => name.endsWith(".sql"));
const sql = (await Promise.all(migrationFiles.map(name => readFile(new URL(name, migrationRoot), "utf8")))).join("\n");

function names(pattern) {
  return [...sql.matchAll(pattern)].map(match => match[1].replaceAll('"', "").toLowerCase());
}

test("every table created in public migrations has RLS enabled and at least one explicit policy", () => {
  const created = new Set(names(/create\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?("?[\w]+"?)/ig));
  const enabled = new Set(names(/alter\s+table\s+(?:if\s+exists\s+)?(?:public\.)?("?[\w]+"?)\s+enable\s+row\s+level\s+security/ig));
  const policyTables = new Set(names(/create\s+policy\s+[\w"]+\s+on\s+(?:public\.)?("?[\w]+"?)/ig));
  const missingRls = [...created].filter(table => !enabled.has(table));
  const missingPolicy = [...created].filter(table => !policyTables.has(table));
  assert.deepEqual(missingRls, [], "RLS missing for public tables: " + missingRls.join(", "));
  assert.deepEqual(missingPolicy, [], "No explicit policy found for public tables: " + missingPolicy.join(", "));
});

test("migration contract includes an executable catalog audit for RLS and policy coverage", async () => {
  const audit = await readFile(new URL("../../../supabase/tests/rls-public-tables.sql", import.meta.url), "utf8");
  assert.match(audit, /pg_class/);
  assert.match(audit, /relrowsecurity/);
  assert.match(audit, /pg_policies/);
  assert.match(audit, /RAISE EXCEPTION/);
});
