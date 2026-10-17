ALTER TABLE public.scheduled_agents
  ADD COLUMN IF NOT EXISTS schedule_time TEXT NOT NULL DEFAULT '00:00',
  ADD COLUMN IF NOT EXISTS schedule_timezone TEXT NOT NULL DEFAULT 'UTC',
  ADD COLUMN IF NOT EXISTS schedule_day SMALLINT,
  ADD COLUMN IF NOT EXISTS last_run_status TEXT NOT NULL DEFAULT 'never',
  ADD COLUMN IF NOT EXISTS last_run_error TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.scheduled_agents'::regclass
      AND conname = 'scheduled_agents_schedule_time_format'
  ) THEN
    ALTER TABLE public.scheduled_agents
      ADD CONSTRAINT scheduled_agents_schedule_time_format
      CHECK (schedule_time ~ '^(?:[01][0-9]|2[0-3]):[0-5][0-9]$');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.scheduled_agents'::regclass
      AND conname = 'scheduled_agents_schedule_timezone_length'
  ) THEN
    ALTER TABLE public.scheduled_agents
      ADD CONSTRAINT scheduled_agents_schedule_timezone_length
      CHECK (char_length(schedule_timezone) BETWEEN 2 AND 80);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.scheduled_agents'::regclass
      AND conname = 'scheduled_agents_schedule_day_range'
  ) THEN
    ALTER TABLE public.scheduled_agents
      ADD CONSTRAINT scheduled_agents_schedule_day_range
      CHECK (schedule_day IS NULL OR schedule_day BETWEEN 0 AND 6);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.scheduled_agents'::regclass
      AND conname = 'scheduled_agents_last_run_status'
  ) THEN
    ALTER TABLE public.scheduled_agents
      ADD CONSTRAINT scheduled_agents_last_run_status
      CHECK (last_run_status IN ('never', 'running', 'completed', 'failed', 'skipped'));
  END IF;
END
$$;
