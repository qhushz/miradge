ALTER TABLE public.agent_devices
  ADD COLUMN IF NOT EXISTS platform TEXT NOT NULL DEFAULT 'unknown'
    CHECK (platform IN ('unknown','chrome','desktop','android')),
  ADD COLUMN IF NOT EXISTS capabilities JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.agent_tasks
  ADD COLUMN IF NOT EXISTS target_device_id UUID
    REFERENCES public.agent_devices(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS agent_tasks_target_device_status_updated_idx
  ON public.agent_tasks (target_device_id, status, updated_at DESC)
  WHERE target_device_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS agent_devices_user_platform_seen_idx
  ON public.agent_devices (user_id, platform, last_seen_at DESC)
  WHERE revoked_at IS NULL;
