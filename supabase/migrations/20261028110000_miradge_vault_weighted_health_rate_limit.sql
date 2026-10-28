-- Charge Vault health checks by the number of provider probes they may trigger.
-- Existing callers remain limited to one unit per verification attempt.
create or replace function public.miradge_consume_vault_verify_rate_weighted(
  _user_id uuid,
  _cost integer default 1,
  _limit integer default 5
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  _count integer;
  _window timestamptz := pg_catalog.date_trunc('minute', pg_catalog.now());
  _safe_limit integer := greatest(1, least(coalesce(_limit, 5), 10));
  _safe_cost integer := greatest(1, least(coalesce(_cost, 1), 10));
begin
  if _user_id is null then
    raise exception 'Vault verification rate-limit user is required' using errcode = '22023';
  end if;

  insert into public.miradge_vault_verify_limits as current_limit
    (user_id, window_start, request_count, updated_at)
  values (_user_id, _window, _safe_cost, pg_catalog.now())
  on conflict (user_id) do update
    set window_start = excluded.window_start,
        request_count = case
          when current_limit.window_start = excluded.window_start
            then current_limit.request_count + excluded.request_count
          else excluded.request_count
        end,
        updated_at = excluded.updated_at
  returning request_count into _count;

  return _count <= _safe_limit;
end;
$$;

revoke all on function public.miradge_consume_vault_verify_rate_weighted(uuid,integer,integer) from public, anon, authenticated;
grant execute on function public.miradge_consume_vault_verify_rate_weighted(uuid,integer,integer) to service_role;
