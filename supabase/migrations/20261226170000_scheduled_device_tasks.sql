-- Scheduled agents can now hand a command to the user's phone or PC when it is due.
ALTER TABLE public.scheduled_agents DROP CONSTRAINT IF EXISTS scheduled_agents_task_kind_check;
ALTER TABLE public.scheduled_agents
  ADD CONSTRAINT scheduled_agents_task_kind_check CHECK (task_kind IN ('reminder', 'schedule', 'device'));
ALTER TABLE public.scheduled_agents
  ADD COLUMN IF NOT EXISTS target_platform text CHECK (target_platform IS NULL OR target_platform IN ('android', 'desktop'));
