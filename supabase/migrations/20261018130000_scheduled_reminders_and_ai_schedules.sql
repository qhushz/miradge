ALTER TABLE public.scheduled_agents
  ADD COLUMN IF NOT EXISTS task_kind TEXT NOT NULL DEFAULT 'schedule';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.scheduled_agents'::regclass
      AND conname = 'scheduled_agents_task_kind_check'
  ) THEN
    ALTER TABLE public.scheduled_agents
      ADD CONSTRAINT scheduled_agents_task_kind_check
      CHECK (task_kind IN ('reminder', 'schedule'));
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS scheduled_agents_kind_user_due_idx
  ON public.scheduled_agents(task_kind, user_id, enabled, next_run_at);

-- Keep existing natural-language reminder rows in the Reminders section.
UPDATE public.scheduled_agents
SET task_kind = 'reminder'
WHERE task_kind = 'schedule'
  AND goal ~* '^\\s*(please\\s+)?(remind me (to|about|of)|set (a )?reminder|create (a )?reminder|alarm for|alarm to|wake me|don''t forget to)\\b';
