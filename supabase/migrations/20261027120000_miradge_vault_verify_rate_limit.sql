create table if not exists public.miradge_vault_verify_limits (
  user_id uuid primary key references auth.users(id) on delete cascade,
  window_start timestamptz not null,
  request_count integer not null default 0 check (request_count >= 0),
  updated_at timestamptz not null default pg_catalog.now()
);
alter table public.miradge_vault_verify_limits enable row level security;
revoke all on table public.miradge_vault_verify_limits from public, anon, authenticated;
grant all on table public.miradge_vault_verify_limits to service_role;

create or replace function public.miradge_consume_vault_verify_rate(_user_id uuid, _limit integer default 5)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  _count integer;
  _window timestamptz := pg_catalog.date_trunc('minute', pg_catalog.now());
  _safe_limit integer := greatest(1, least(coalesce(_limit, 5), 10));
begin
  if _user_id is null then raise exception 'Vault verification rate-limit user is required' using errcode = '22023'; end if;
  insert into public.miradge_vault_verify_limits as current_limit (user_id, window_start, request_count, updated_at)
  values (_user_id, _window, 1, pg_catalog.now())
  on conflict (user_id) do update
    set window_start = excluded.window_start,
        request_count = case when current_limit.window_start = excluded.window_start then current_limit.request_count + 1 else 1 end,
        updated_at = excluded.updated_at
  returning request_count into _count;
  return _count <= _safe_limit;
end; $$;
revoke all on function public.miradge_consume_vault_verify_rate(uuid,integer) from public, anon, authenticated;
grant execute on function public.miradge_consume_vault_verify_rate(uuid,integer) to service_role;
