-- Defence in depth: a task may only target a device owned by the same user, even for direct table writes under RLS.
CREATE OR REPLACE FUNCTION public.agent_tasks_target_owner_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.target_device_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.agent_devices d WHERE d.id = NEW.target_device_id AND d.user_id = NEW.user_id
  ) THEN
    RAISE EXCEPTION 'target device does not belong to this user' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.agent_tasks_target_owner_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS agent_tasks_target_owner_guard ON public.agent_tasks;
CREATE TRIGGER agent_tasks_target_owner_guard
  BEFORE INSERT OR UPDATE OF target_device_id, user_id ON public.agent_tasks
  FOR EACH ROW EXECUTE FUNCTION public.agent_tasks_target_owner_guard();
