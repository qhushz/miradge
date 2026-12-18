ALTER TABLE public.agent_devices
  ADD COLUMN IF NOT EXISTS platform TEXT NOT NULL DEFAULT 'unknown'
    CHECK (platform IN ('unknown','chrome','desktop','android')),
  ADD COLUMN IF NOT EXISTS capabilities JSONB NOT NULL DEFAULT '{}'::jsonb;

-- Preserve reachability for existing paired clients created before platform metadata existed.
-- Desktop activation used a distinct stable name; the generic legacy pair token was the Chrome extension token.
UPDATE public.agent_devices SET platform = 'desktop'
  WHERE platform = 'unknown' AND name = 'MIRADGE Desktop';
UPDATE public.agent_devices SET platform = 'chrome'
  WHERE platform = 'unknown' AND name = 'MIRADGE Agent';

ALTER TABLE public.agent_tasks
  ADD COLUMN IF NOT EXISTS target_device_id UUID
    REFERENCES public.agent_devices(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS agent_tasks_target_device_status_updated_idx
  ON public.agent_tasks (target_device_id, status, updated_at DESC)
  WHERE target_device_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS agent_devices_user_platform_seen_idx
  ON public.agent_devices (user_id, platform, last_seen_at DESC)
  WHERE revoked_at IS NULL;
