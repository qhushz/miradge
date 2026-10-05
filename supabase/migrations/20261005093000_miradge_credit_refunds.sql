create or replace function public.miradge_refund_credit(
  _subject text,
  _user_id uuid,
  _resource text,
  _units integer
)
returns jsonb
language plpgsql
security definer
set search_path=public
as $$
declare
  p timestamptz := date_trunc('month', now());
  current_used integer := 0;
  new_used integer := 0;
  plan_name text := public.miradge_credit_plan(_user_id);
  lim integer := public.miradge_credit_limit(plan_name, _resource);
begin
  if _resource not in ('requests','images','videos','audio_minutes','research','cowork') or _units <= 0 then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;

  perform pg_advisory_xact_lock(hashtextextended(coalesce(_subject,'unknown') || ':' || _resource || ':' || p::text, 0));

  select used into current_used
  from public.miradge_credit_usage
  where subject=coalesce(_subject,'unknown') and period_start=p and resource=_resource
  for update;

  if not found then
    return jsonb_build_object('ok', true, 'used', 0, 'limit', lim, 'remaining', lim);
  end if;

  new_used := greatest(0, current_used - _units);

  update public.miradge_credit_usage
  set used = new_used
  where subject=coalesce(_subject,'unknown') and period_start=p and resource=_resource;

  return jsonb_build_object(
    'ok', true,
    'used', new_used,
    'limit', lim,
    'remaining', greatest(0, lim - new_used)
  );
end;
$$;

revoke execute on function public.miradge_refund_credit(text,uuid,text,integer) from public,anon,authenticated;
grant execute on function public.miradge_refund_credit(text,uuid,text,integer) to service_role;
