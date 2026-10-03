ALTER TABLE public.agent_tasks
  DROP CONSTRAINT IF EXISTS agent_tasks_kind_check;

ALTER TABLE public.agent_tasks
  ADD CONSTRAINT agent_tasks_kind_check
  CHECK (kind IN ('browser', 'desktop', 'code'));