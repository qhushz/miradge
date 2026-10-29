import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("RLS policy optimization preserves user isolation and uses statement-stable auth checks", async () => {
  const migration = await read("../../../supabase/migrations/20261029123000_miradge_rls_initplan_fk_index_tuning.sql");
  const policies = [
    ['own agent devices', 'agent_devices', 'user_id'],
    ['own agent tasks', 'agent_tasks', 'user_id'],
    ['own messages', 'messages', 'user_id'],
    ['own profile', 'profiles', 'id'],
    ['own projects', 'projects', 'user_id'],
    ['own subscription read', 'subscriptions', 'user_id'],
    ['own threads', 'threads', 'user_id'],
    ['Users can read their own notifications', 'user_notifications', 'user_id']
  ];

  for (const [policyName, tableName, ownerColumn] of policies) {
    assert.match(
      migration,
      new RegExp('ALTER POLICY "' + policyName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '" ON public\\.' + tableName +
        '[\\s\\S]*?USING \\(\\(SELECT auth\\.uid\\(\\)\\) = ' + ownerColumn + '\\)', 'i'),
      'expected ' + policyName + ' to retain owner scoping with an initplan auth check'
    );
  }

  for (const policyName of ['own agent devices', 'own agent tasks', 'own messages', 'own profile', 'own projects', 'own threads']) {
    assert.match(
      migration,
      new RegExp('ALTER POLICY "' + policyName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '" ON public\\.[\\s\\S]*?WITH CHECK \\(\\(SELECT auth\\.uid\\(\\)\\)', 'i'),
      'expected ' + policyName + ' to retain write-side owner scoping'
    );
  }
});

test("Missing child-side foreign-key indexes are added idempotently", async () => {
  const migration = await read("../../../supabase/migrations/20261029123000_miradge_rls_initplan_fk_index_tuning.sql");
  const indexNames = [
    'artifact_versions_author_user_id_idx',
    'autonomous_task_events_task_user_idx',
    'autonomous_task_steps_task_user_idx',
    'autonomous_tasks_approved_by_idx',
    'autonomous_tasks_project_id_idx',
    'autonomous_tasks_scheduled_agent_id_idx',
    'miradge_byo_payments_user_id_idx',
    'user_notifications_schedule_id_idx'
  ];

  for (const indexName of indexNames) {
    assert.match(
      migration,
      new RegExp('CREATE INDEX IF NOT EXISTS ' + indexName + '\\s+ON public\\.', 'i'),
      'expected idempotent FK index ' + indexName
    );
  }
});
