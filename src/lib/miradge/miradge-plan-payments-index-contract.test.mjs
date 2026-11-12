import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

test("plan payment user foreign key has a covering index migration", async () => {
  const migration = await readFile(
    new URL("../../../supabase/migrations/20261112140000_index_miradge_plan_payments_user_id.sql", import.meta.url),
    "utf8",
  );
  assert.match(migration, /create index if not exists miradge_plan_payments_user_id_idx/i);
  assert.match(migration, /on public\.miradge_plan_payments\s*\(user_id\)/i);
});
