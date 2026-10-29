-- Keep RLS authorization semantics unchanged while evaluating auth.uid() once per statement.
ALTER POLICY "own agent devices" ON public.agent_devices
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);

ALTER POLICY "own agent tasks" ON public.agent_tasks
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);

ALTER POLICY "own messages" ON public.messages
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);

ALTER POLICY "own profile" ON public.profiles
  USING ((SELECT auth.uid()) = id)
  WITH CHECK ((SELECT auth.uid()) = id);

ALTER POLICY "own projects" ON public.projects
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);

ALTER POLICY "own subscription read" ON public.subscriptions
  USING ((SELECT auth.uid()) = user_id);

ALTER POLICY "own threads" ON public.threads
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);

ALTER POLICY "Users can read their own notifications" ON public.user_notifications
  USING ((SELECT auth.uid()) = user_id);

-- Cover child-side foreign keys so parent deletes/updates and joins do not require full scans.
CREATE INDEX IF NOT EXISTS artifact_versions_author_user_id_idx
  ON public.artifact_versions (author_user_id);

CREATE INDEX IF NOT EXISTS autonomous_task_events_task_user_idx
  ON public.autonomous_task_events (task_id, user_id);

CREATE INDEX IF NOT EXISTS autonomous_task_steps_task_user_idx
  ON public.autonomous_task_steps (task_id, user_id);

CREATE INDEX IF NOT EXISTS autonomous_tasks_approved_by_idx
  ON public.autonomous_tasks (approved_by);

CREATE INDEX IF NOT EXISTS autonomous_tasks_project_id_idx
  ON public.autonomous_tasks (project_id);

CREATE INDEX IF NOT EXISTS autonomous_tasks_scheduled_agent_id_idx
  ON public.autonomous_tasks (scheduled_agent_id);

CREATE INDEX IF NOT EXISTS miradge_byo_payments_user_id_idx
  ON public.miradge_byo_payments (user_id);

CREATE INDEX IF NOT EXISTS user_notifications_schedule_id_idx
  ON public.user_notifications (schedule_id);
