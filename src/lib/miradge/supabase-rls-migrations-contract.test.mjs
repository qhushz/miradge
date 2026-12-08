import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";

const migrationRoot = new URL("../../../supabase/migrations/", import.meta.url);
const migrationFiles = (await readdir(migrationRoot)).filter(name => name.endsWith(".sql")).sort();
const migrations = await Promise.all(migrationFiles.map(name => readFile(new URL(name, migrationRoot), "utf8")));

function normalizeIdentifier(value) {
  return value.replace(/"/g, "").toLowerCase();
}

function tableName(match) {
  return normalizeIdentifier(match[1] ? match[2] : match[3]);
}

function publicTableNames(pattern) {
  const found = new Set();
  for (const migration of migrations) {
    for (const match of migration.matchAll(pattern)) {
      const schema = match[1] ? normalizeIdentifier(match[1]) : "public";
      if (schema === "public") found.add(normalizeIdentifier(match[2]));
    }
  }
  return found;
}

function policyTableAndName(statement, keyword) {
  const match = statement.match(new RegExp(
    keyword + "\\s+(?:if\\s+(?:not\\s+)?exists\\s+)?(?:\\\"?([^\\\".]+)\\\"?\\s*\\.\\s*)?(\\\"?[^\\\".]+\\\"?)\\s+(?:on\\s+(?:\\\"?([^\\\".]+)\\\"?\\s*\\.\\s*)?(\\\"?[^\\\".]+\\\"?))",
    "i"
  ));
  if (!match) return null;
  const name = normalizeIdentifier(match[1]);
  const schema = match[2] ? normalizeIdentifier(match[3]) : "public";
  const table = normalizeIdentifier(match[4]);
  return { name, schema, table };
}

function finalPolicies() {
  const state = new Map();
  for (const migration of migrations) {
    // Parse policy DDL statements in source order. CREATE OR REPLACE updates the
    // same policy identity; DROP removes it, so earlier permissive policies do
    // not count after a later migration replaces them.
    const statements = migration.match(/(?:create\\s+(?:or\\s+replace\\s+)?policy|drop\\s+policy)\\b[\\s\\S]*?;/gi) ?? [];
    for (const statement of statements) {
      if (/^\\s*drop\\s+policy\\b/i.test(statement)) {
        const parsed = policyTableAndName(statement, "drop\\s+policy");
        if (parsed?.schema === "public") state.delete(`${parsed.schema}.${parsed.table}.${parsed.name}`);
        continue;
      }
      const parsed = statement.match(/^\\s*create\\s+(?:or\\s+replace\\s+)?policy\\s+(\\\"?[^\\\"\\s]+\\\"?)\\s+on\\s+(?:(\\\"?[^\\\".]+\\\"?)\\s*\\.\\s*)?(\\\"?[^\\\"\\s]+\\\"?)/i);
      if (!parsed) continue;
      const name = normalizeIdentifier(parsed[1]);
      const schema = parsed[2] ? normalizeIdentifier(parsed[2]) : "public";
      const table = normalizeIdentifier(parsed[3]);
      if (schema !== "public") continue;
      const to = statement.match(/\\bto\\s+([\\s\\S]*?)(?=\\busing\\b|\\bwith\\s+check\\b|;)/i);
      const roles = to ? to[1].split(",").map(role => normalizeIdentifier(role.trim())).filter(Boolean) : ["public"];
      const using = statement.match(/\\busing\\s*\\(([^)]*)\\)/i)?.[1]?.trim() ?? null;
      state.set(`${schema}.${table}.${name}`, { schema, table, name, roles, using });
    }
  }
  return [...state.values()];
}

test("every table created in public migrations has RLS enabled and final explicit policies", () => {
  const created = publicTableNames(/create\\s+table\\s+(?:if\\s+not\\s+exists\\s+)?(?:(\\\"?[^\\\".]+\\\"?)\\s*\\.\\s*)?(\\\"?[^\\\"\\s(]+\\\"?)/ig);
  const enabled = publicTableNames(/alter\\s+table\\s+(?:if\\s+exists\\s+)?(?:(\\\"?[^\\\".]+\\\"?)\\s*\\.\\s*)?(\\\"?[^\\\"\\s]+\\\"?)\\s+enable\\s+row\\s+level\\s+security/ig);
  const policies = finalPolicies();
  const policyTables = new Set(policies.map(policy => policy.table));
  const missingRls = [...created].filter(table => !enabled.has(table));
  const missingPolicy = [...created].filter(table => !policyTables.has(table));
  const unsafeOpen = policies.filter(policy => {
    if (policy.using === null || !/^\\(*\\s*true\\s*\\)*$/i.test(policy.using)) return false;
    // PUBLIC includes anon and authenticated. Explicit role lists are checked
    // individually, with quoted/case-insensitive role identifiers normalized.
    return policy.roles.includes("public") || policy.roles.includes("anon") || policy.roles.includes("authenticated");
  }).map(policy => `${policy.table}.${policy.name} TO ${policy.roles.join(",")} USING (${policy.using})`);
  assert.deepEqual(missingRls, [], "RLS missing for public tables: " + missingRls.join(", "));
  assert.deepEqual(missingPolicy, [], "No final explicit policy found for public tables: " + missingPolicy.join(", "));
  assert.deepEqual(unsafeOpen, [], "Final permissive USING (true) policies remain: " + unsafeOpen.join(", "));
});

test("migration contract includes an executable catalog audit for RLS and policy coverage", async () => {
  const audit = await readFile(new URL("../../../supabase/tests/rls-public-tables.sql", import.meta.url), "utf8");
  assert.match(audit, /pg_class/);
  assert.match(audit, /relrowsecurity/);
  assert.match(audit, /pg_policies/);
  assert.match(audit, /RAISE EXCEPTION/);
});
