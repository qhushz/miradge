import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";

const migrationRoot = new URL("../../../supabase/migrations/", import.meta.url);
const migrationFiles = (await readdir(migrationRoot)).filter(name => name.endsWith(".sql")).sort();
const migrations = await Promise.all(migrationFiles.map(name => readFile(new URL(name, migrationRoot), "utf8")));

function normalizeIdentifier(value) {
  return value.replace(/"/g, "").toLowerCase();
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

function finalPolicies() {
  const state = new Map();
  for (const migration of migrations) {
    const statements = migration.match(/(?:create\s+(?:or\s+replace\s+)?policy|drop\s+policy)\b[\s\S]*?;/gi) ?? [];
    for (const statement of statements) {
      const drop = statement.match(/^\s*drop\s+policy\s+(?:if\s+exists\s+)?("?[^"\s]+"?)\s+on\s+(?:( "?[^".]+"?)\s*\.\s*)?("?[^"\s]+"?)/i);
      if (drop) {
        const name = normalizeIdentifier(drop[1]);
        const schema = drop[2] ? normalizeIdentifier(drop[2].trim()) : "public";
        const table = normalizeIdentifier(drop[3]);
        if (schema === "public") state.delete(schema + "." + table + "." + name);
        continue;
      }
      const create = statement.match(/^\s*create\s+(?:or\s+replace\s+)?policy\s+("?[^"\s]+"?)\s+on\s+(?:(("?[^".]+"?)")\s*\.\s*)?("?[^"\s]+"?)/i);
      // A simpler schema-qualified/unqualified parser avoids treating quoted
      // identifiers as regex groups and handles PostgreSQL's optional schema.
      const parsed = statement.match(/^\s*create\s+(?:or\s+replace\s+)?policy\s+("?[^"\s]+"?)\s+on\s+((?:"[^"]+"|[\w$]+)\s*\.\s*)?("?[^"\s]+"?)/i);
      if (!parsed) continue;
      const name = normalizeIdentifier(parsed[1]);
      const tableRef = parsed[2] ? parsed[2].trim().split(".") : ["public"];
      const schema = tableRef.length > 1 ? normalizeIdentifier(tableRef[0].trim()) : "public";
      const table = normalizeIdentifier(parsed[3]);
      if (schema !== "public") continue;
      const to = statement.match(/\bto\s+([\s\S]*?)(?=\busing\b|\bwith\s+check\b|;)/i);
      const roles = to ? to[1].split(",").map(role => normalizeIdentifier(role.trim())).filter(Boolean) : ["public"];
      const using = statement.match(/\busing\s*\(([^)]*)\)/i)?.[1]?.trim() ?? null;
      state.set(schema + "." + table + "." + name, { schema, table, name, roles, using });
    }
  }
  return [...state.values()];
}

test("every table created in public migrations has RLS enabled and final explicit policies", () => {
  const created = publicTableNames(/create\s+table\s+(?:if\s+not\s+exists\s+)?(?:(("?[^".]+"?)|[\w$]+)\s*\.\s*)?("?[^"\s(]+="?)/ig);
  const enabled = publicTableNames(/alter\s+table\s+(?:if\s+exists\s+)?(?:(("?[^".]+"?)|[\w$]+)\s*\.\s*)?("?[^"\s]+="? )\s+enable\s+row\s+level\s+security/ig);
  const policies = finalPolicies();
  const policyTables = new Set(policies.map(policy => policy.table));
  const missingRls = [...created].filter(table => !enabled.has(table));
  const missingPolicy = [...created].filter(table => !policyTables.has(table));
  const unsafeOpen = policies.filter(policy =>
    policy.using !== null &&
    /^\(*\s*true\s*\)*$/i.test(policy.using) &&
    (policy.roles.includes("public") || policy.roles.includes("anon") || policy.roles.includes("authenticated"))
  ).map(policy => policy.table + "." + policy.name + " TO " + policy.roles.join(",") + " USING (" + policy.using + ")");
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
