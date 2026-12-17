-- Credits belong to the pass that paid for them.
-- Before: every plan counted usage against the calendar month, so a user who spent a daily pass and bought another
-- the next day (or a weekly pass after a daily one) started with nothing left. Each purchase replaces the previous
-- pass (current_period_end = now() + duration), so the pass start is end - duration. Free users keep the monthly window.

create or replace function public.miradge_credit_period_start(_user_id uuid, _plan text)
returns timestamptz
language sql
stable
security definer
set search_path to 'pg_catalog', 'public'
as $$
  select coalesce(
    (select case lower(s.plan)
              when 'daily' then s.current_period_end - interval '24 hours'
              when 'weekly' then s.current_period_end - interval '7 days'
              when 'pro' then s.current_period_end - interval '1 month'
              when 'max' then s.current_period_end - interval '1 month'
            end
       from public.subscriptions s
      where s.user_id = _user_id and s.status in ('active','trialing')
        and s.current_period_end > now() and lower(s.plan) = lower(coalesce(_plan,'free'))
      order by s.current_period_end desc limit 1),
    date_trunc('month', now()))
$$;

create or replace function public.miradge_credit_period_end(_user_id uuid, _plan text)
returns timestamptz
language sql
stable
security definer
set search_path to 'pg_catalog', 'public'
as $$
  select coalesce(
    (select s.current_period_end
       from public.subscriptions s
      where s.user_id = _user_id and s.status in ('active','trialing')
        and s.current_period_end > now() and lower(s.plan) = lower(coalesce(_plan,'free'))
        and lower(s.plan) in ('daily','weekly','pro','max')
      order by s.current_period_end desc limit 1),
    date_trunc('month', now()) + interval '1 month')
$$;

revoke all on function public.miradge_credit_period_start(uuid, text) from public, anon, authenticated;
revoke all on function public.miradge_credit_period_end(uuid, text) from public, anon, authenticated;
grant execute on function public.miradge_credit_period_start(uuid, text) to service_role;
grant execute on function public.miradge_credit_period_end(uuid, text) to service_role;

create or replace function public.miradge_consume_credit(_subject text, _user_id uuid, _resource text, _units integer)
returns jsonb
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
 plan_name text := public.miradge_credit_plan(_user_id);
 p timestamptz := public.miradge_credit_period_start(_user_id, plan_name);
 lim integer := public.miradge_credit_limit(plan_name, _resource);
 used_now integer := 0;
begin
 if _resource not in ('requests','images','videos','audio_minutes','research','cowork') or _units <= 0 then
  return jsonb_build_object('allowed',false,'reason','invalid');
 end if;
 perform pg_advisory_xact_lock(hashtextextended(coalesce(_subject,'unknown')||':'||_resource||':'||p::text,0));
 insert into public.miradge_credit_usage(subject,period_start,resource,used)
 values(coalesce(_subject,'unknown'),p,_resource,0) on conflict do nothing;
 select used into used_now from public.miradge_credit_usage
 where subject=coalesce(_subject,'unknown') and period_start=p and resource=_resource for update;
 if used_now + _units > lim then
  return jsonb_build_object('allowed',false,'reason','credit_exhausted','used',used_now,'limit',lim,'remaining',greatest(0,lim-used_now),'resource',_resource,'plan',plan_name);
 end if;
 update public.miradge_credit_usage set used=used+_units where subject=coalesce(_subject,'unknown') and period_start=p and resource=_resource;
 return jsonb_build_object('allowed',true,'used',used_now+_units,'limit',lim,'remaining',greatest(0,lim-used_now-_units),'resource',_resource,'plan',plan_name);
end;
$function$;

create or replace function public.miradge_refund_credit(_subject text, _user_id uuid, _resource text, _units integer)
returns jsonb
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  plan_name text := public.miradge_credit_plan(_user_id);
  p timestamptz := public.miradge_credit_period_start(_user_id, plan_name);
  current_used integer := 0;
  new_used integer := 0;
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

  return jsonb_build_object('ok', true, 'used', new_used, 'limit', lim, 'remaining', greatest(0, lim - new_used));
end;
$function$;

create or replace function public.miradge_peek_credits(_subject text, _user_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
 plan_name text := public.miradge_credit_plan(_user_id);
 p timestamptz := public.miradge_credit_period_start(_user_id, plan_name);
begin
 return jsonb_build_object(
 'plan',plan_name,'periodStart',p,'periodEnd',public.miradge_credit_period_end(_user_id, plan_name),
 'requests',jsonb_build_object('used',coalesce((select used from public.miradge_credit_usage where subject=_subject and period_start=p and resource='requests'),0),'limit',public.miradge_credit_limit(plan_name,'requests')),
 'images',jsonb_build_object('used',coalesce((select used from public.miradge_credit_usage where subject=_subject and period_start=p and resource='images'),0),'limit',public.miradge_credit_limit(plan_name,'images')),
 'videos',jsonb_build_object('used',coalesce((select used from public.miradge_credit_usage where subject=_subject and period_start=p and resource='videos'),0),'limit',public.miradge_credit_limit(plan_name,'videos')),
 'audio_minutes',jsonb_build_object('used',coalesce((select used from public.miradge_credit_usage where subject=_subject and period_start=p and resource='audio_minutes'),0),'limit',public.miradge_credit_limit(plan_name,'audio_minutes')),
 'research',jsonb_build_object('used',coalesce((select used from public.miradge_credit_usage where subject=_subject and period_start=p and resource='research'),0),'limit',public.miradge_credit_limit(plan_name,'research')),
 'cowork',jsonb_build_object('used',coalesce((select used from public.miradge_credit_usage where subject=_subject and period_start=p and resource='cowork'),0),'limit',public.miradge_credit_limit(plan_name,'cowork'))
 );
end;
$function$;
