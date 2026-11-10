import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("pg_net is registered outside public and SECURITY DEFINER RPCs pin pg_catalog first", async () => {
  const migration = await read("../../../supabase/migrations/20261110080000_harden_pg_net_registration_and_definer_search_paths.sql");
  assert.match(migration, /IF EXISTS \(SELECT 1 FROM net\.http_request_queue\)[\s\S]*?RAISE EXCEPTION/i);
  assert.match(migration, /DROP EXTENSION pg_net;\s*CREATE EXTENSION pg_net WITH SCHEMA extensions;/i);
  for (const signature of [
    "consume_auth_attempt_quota(text, integer, integer, integer)",
    "consume_quota(text, integer, integer, integer)",
    "miradge_consume_credit(text, uuid, text, integer)",
    "miradge_credit_limit(text, text)",
    "miradge_credit_plan(uuid)",
    "miradge_peek_credits(text, uuid)",
    "miradge_refund_credit(text, uuid, text, integer)",
    "peek_quota(text, integer)",
  ]) {
    assert.ok(
      migration.includes(`ALTER FUNCTION public.${signature}\n  SET search_path TO pg_catalog, public;`),
      `Missing pinned search_path for ${signature}`
    );
  }
});
