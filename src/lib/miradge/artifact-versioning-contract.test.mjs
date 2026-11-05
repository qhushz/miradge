import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("artifact updates use optimistic concurrency and return a conflict instead of overwriting newer edits", async () => {
  const api = await read("../../routes/api/workspace.ts");
  const updateStart = api.indexOf('if (action === "save_artifact")');
  const deleteStart = api.indexOf('if (action === "remember")', updateStart);
  const save = api.slice(updateStart, deleteStart > updateStart ? deleteStart : undefined);

  assert.ok(save.includes("expectedVersion"), "updates must require the version the editor originally loaded");
  assert.ok(save.includes('.eq("current_version", expectedVersion)'), "database update must compare-and-swap the current version");
  assert.ok(save.includes('status: 409'), "concurrent edits must return HTTP 409");
  assert.ok(save.includes('code: "ARTIFACT_VERSION_CONFLICT"'), "concurrent edit response must be machine-readable");
});

test("artifact restore is owner-scoped, version-scoped and protected by expected current version", async () => {
  const api = await read("../../routes/api/workspace.ts");
  const migration = await read("../../../supabase/migrations/20261019140420_miradge_artifact_restore_rpc.sql");
  const restoreStart = api.indexOf('if (action === "restore_artifact_version")');
  const saveStart = api.indexOf('if (action === "save_artifact")', restoreStart);
  const restore = api.slice(restoreStart, saveStart);

  assert.ok(restore.includes("p_user_id: uid"));
  assert.ok(restore.includes("p_artifact_id: id"));
  assert.ok(restore.includes("p_version_number: versionNumber"));
  assert.ok(restore.includes("p_expected_current_version: expectedVersion"));
  assert.ok(restore.includes('status: 409'));
  assert.ok(migration.includes("WHERE id = p_artifact_id AND user_id = p_user_id"));
  assert.ok(migration.includes("FOR UPDATE"), "restore must lock the artifact row");
  assert.ok(migration.includes("current_artifact.current_version <> p_expected_current_version"));
  assert.ok(migration.includes("set_config('miradge.artifact_source', 'restore', true)"));
});

test("artifact version trigger captures immutable snapshots with a SHA-256 content hash", async () => {
  const migration = await read("../../../supabase/migrations/20261019135056_miradge_autonomous_tasks_artifact_versions.sql");
  assert.ok(migration.includes("CREATE TABLE IF NOT EXISTS public.artifact_versions"));
  assert.ok(migration.includes("UNIQUE (artifact_id, version_number)"));
  assert.ok(migration.includes("CREATE OR REPLACE FUNCTION public.set_artifact_version_number()"));
  assert.ok(migration.includes("NEW.current_version := OLD.current_version + 1"));
  assert.ok(migration.includes("CREATE OR REPLACE FUNCTION public.capture_artifact_version()"));
  assert.ok(migration.includes("extensions.digest(convert_to(NEW.content, 'UTF8'), 'sha256')"));
  assert.ok(migration.includes("AFTER INSERT OR UPDATE OF"));
});

test("artifact version history is filtered through the parent artifact's owner policy", async () => {
  const migration = await read("../../../supabase/migrations/20261019135056_miradge_autonomous_tasks_artifact_versions.sql");
  assert.ok(migration.includes("ALTER TABLE public.artifact_versions ENABLE ROW LEVEL SECURITY"));
  assert.ok(migration.includes("GRANT SELECT ON TABLE public.artifact_versions TO authenticated"));
  assert.ok(migration.includes("a.user_id = (SELECT auth.uid())"));
  assert.ok(migration.includes("REFERENCES public.artifacts(id) ON DELETE CASCADE"));
});
