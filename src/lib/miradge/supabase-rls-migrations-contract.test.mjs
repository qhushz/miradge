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
  const statements = migrations.flatMap(migration =>
    migration.match(/(?:create\s+(?:or\s+replace\s+)?policy|drop\s+policy)\b[\s\S]*?;/gi) ?? []
  );
  for (const statement of statements) {
    const drop = statement.match(/^\s*drop\s+policy\s+(?:if\s+exists\s+)?("[^"]+"|[\w$]+)\s+on\s+(?:(?:"?([\w$]+)"?)\s*\.\s*)("?[\w$]+"?)/i);
    if (drop) {
      const name = normalizeIdentifier(drop[1]);
      const schema = drop[2] ? normalizeIdentifier(drop[2]) : "public";
      const table = normalizeIdentifier(drop[3]);
      if (schema === "public") state.delete(schema + "." + table + "." + name);
      continue;
    }
    const create = statement.match(/^\s*create\s+(?:or\s+replace\s+)?policy\s+("[^"]+"|[\w$]+)\s+on\s+(?:(?:"?([\w$]+)"?)\s*\.\s*)("?[\w$]+"?)/i);
    if (!create) continue;
    const name = normalizeIdentifier(create[1]);
    const schema = create[2] ? normalizeIdentifier(create[2]) : "public";
    const table = normalizeIdentifier(create[3]);
    if (schema !== "public") continue;
    const to = statement.match(/\bto\s+([\s\S]*?)(?=\busing\b|\bwith\s+check\b|;)/i);
    const roles = to ? to[1].split(",").map(role => normalizeIdentifier(role.trim())).filter(Boolean) : ["public"];
    const using = (() => {
      const m = statement.match(/\busing\s*\(/i);
      if (!m) return null;
      let depth = 1, i = m.index + m[0].length;
      const start = i;
      for (; i < statement.length && depth > 0; i++) depth += statement[i] === "(" ? 1 : statement[i] === ")" ? -1 : 0;
      return statement.slice(start, i - 1).trim();
    })();
    state.set(schema + "." + table + "." + name, { schema, table, name, roles, using });
  }
  return [...state.values()];
}

// Server-only tables: RLS is enabled and NO client policy exists, so anon/authenticated
// are denied everything and only the server (service_role) can read or write them.
// A new table must either get an explicit policy or be added here deliberately.
const SERVER_ONLY_TABLES = new Set([
  "usage_counters",
  "google_connections",
  "miradge_credit_plans",
  "miradge_credit_usage",
  "mcp_connections",
  "miradge_research_jobs",
  "miradge_auth_attempt_limits",
  "miradge_gmail_drafts",
  "scheduled_gmail_sends",
  "miradge_internal_cron_tokens",
  "user_push_subscriptions",
  "miradge_vault_credentials",
  "miradge_byo_payments",
  "miradge_byo_passes",
  "miradge_byo_rate_limits",
  "miradge_vault_verify_limits",
  "miradge_plan_payments",
  "app_diagnostics",
  "app_link_requests",
]);

test("every table created in public migrations has RLS enabled and final explicit policies", () => {
  const created = publicTableNames(/create\s+table\s+(?:if\s+not\s+exists\s+)?(?:(?:"?([\w$]+)"?)\s*\.\s*)("?[\w$]+"?)/ig);
  const enabled = publicTableNames(/alter\s+table\s+(?:if\s+exists\s+)?(?:(?:"?([\w$]+)"?)\s*\.\s*)("?[\w$]+"?)\s+enable\s+row\s+level\s+security/ig);
  const policies = finalPolicies();
  const policyTables = new Set(policies.map(policy => policy.table));
  const missingRls = [...created].filter(table => !enabled.has(table));
  const missingPolicy = [...created].filter(table => !policyTables.has(table) && !SERVER_ONLY_TABLES.has(table));
  const staleServerOnly = [...SERVER_ONLY_TABLES].filter(table => policyTables.has(table) || !created.has(table));
  const unsafeOpen = policies.filter(policy =>
    policy.using !== null &&
    /^\(*\s*true\s*\)*$/i.test(policy.using) &&
    (policy.roles.includes("public") || policy.roles.includes("anon") || policy.roles.includes("authenticated"))
  ).map(policy => policy.table + "." + policy.name + " TO " + policy.roles.join(",") + " USING (" + policy.using + ")");
  assert.deepEqual(missingRls, [], "RLS missing for public tables: " + missingRls.join(", "));
  assert.deepEqual(missingPolicy, [], "No final explicit policy found for public tables: " + missingPolicy.join(", "));
  assert.deepEqual(staleServerOnly, [], "SERVER_ONLY_TABLES entries that now have a policy or no longer exist: " + staleServerOnly.join(", "));
  assert.deepEqual(unsafeOpen, [], "Final permissive USING (true) policies remain: " + unsafeOpen.join(", "));
});

test("migration contract includes an executable catalog audit for RLS and policy coverage", async () => {
  const audit = await readFile(new URL("../../../supabase/tests/rls-public-tables.sql", import.meta.url), "utf8");
  assert.match(audit, /pg_class/);
  assert.match(audit, /relrowsecurity/);
  assert.match(audit, /pg_policies/);
  assert.match(audit, /RAISE EXCEPTION/);
});
