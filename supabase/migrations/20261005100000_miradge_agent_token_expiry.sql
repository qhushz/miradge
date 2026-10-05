-- Expire local-agent bearer credentials so a leaked pairing token
-- cannot remain valid indefinitely.
alter table public.agent_devices
  add column if not exists expires_at timestamptz;

update public.agent_devices
set expires_at = coalesce(expires_at, created_at + interval '30 days')
where expires_at is null;

alter table public.agent_devices
  alter column expires_at set default (now() + interval '30 days');

create index if not exists agent_devices_active_idx
  on public.agent_devices(user_id, revoked_at, expires_at);
