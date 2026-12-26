-- One ordered event stream per agent task. PC and phone both append here; the owner can read it.
CREATE TABLE IF NOT EXISTS public.agent_task_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  task_id uuid NOT NULL REFERENCES public.agent_tasks(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('goal','plan','observation','action','verify','note','done','error')),
  data jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS agent_task_events_task_idx ON public.agent_task_events (task_id, id);
CREATE INDEX IF NOT EXISTS agent_task_events_user_idx ON public.agent_task_events (user_id, created_at DESC);
ALTER TABLE public.agent_task_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agent_task_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.agent_task_events TO authenticated;
GRANT ALL ON public.agent_task_events TO service_role;
CREATE POLICY "Owners read their task events" ON public.agent_task_events
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
