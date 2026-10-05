-- MIRADGE metered credits and plan entitlements.
-- Keeps expensive generation, research and execution bounded by a server-side
-- monthly allowance instead of an "unlimited" boolean.

create table if not exists public.plan_entitlements (
  plan text primary key,
  request_credits integer not null,
  image_credits integer not null,
  video_credits integer not null,
  audio_minutes integer not null,
  research_credits integer not null,
  cowork_credits integer not null,
  updated_at timestamptz not null default now()
);

insert into public.plan_entitlements(plan, request_credits, image_credits, video_credits, audio_minutes, research_credits, cowork_credits)
values
  ('free', 100, 5, 1, 30, 3, 5),
  ('pro', 2500, 100, 20, 300, 50, 100),
  ('max', 10000, 500, 100, 1500, 200, 500)
on conflict (plan) do update set
  request_credits = excluded.request_credits,
  image_credits = excluded.image_credits,
  video_credits = excluded.video_credits,
  audio_minutes = excluded.audio_minutes,
  research_credits = excluded.research_credits,
  cowork_credits = excluded.cowork_credits,
  updated_at = now();

create table if not exists public.credit_usage (
  subject text not null,
  period_start timestamptz not null,
  resource text not null check (resource in ('requests','images','videos','audio_minutes','research','cowork')),
  used integer not null default 0 check (used >= 0),
  updated_at timestamptz not null default now(),
  primary key (subject, period_start, resource)
);

create index if not exists credit_usage_subject_idx
  on public.credit_usage(subject, period_start desc);

create table if not exists public.credit_events (
  id uuid primary key default gen_random_uuid(),
  subject text not null,
  user_id uuid references auth.users(id) on delete set null,
  resource text not null check (resource in ('requests','images','videos','audio_minutes','research','cowork')),
  units integer not null,
  direction text not null check (direction in ('debit','refund','adjustment')),
  plan text not null,
  period_start timestamptz not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists credit_events_subject_created_idx
  on public.credit_events(subject, created_at desc);

grant select on public.plan_entitlements to authenticated;
grant all on public.plan_entitlements to service_role;
grant all on public.credit_usage to service_role;
grant all on public.credit_events to service_role;

alter table public.plan_entitlements enable row level security;
alter table public.credit_usage enable row level security;
alter table public.credit_events enable row level security;

create or replace function public.miradge_resource_limit(
  _plan text,
  _resource text
)
returns integer
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  value integer;
begin
  select case _resource
    when 'requests' then request_credits
    when 'images' then image_credits
    when 'videos' then video_credits
    when 'audio_minutes' then audio_minutes
    when 'research' then research_credits
    when 'cowork' then cowork_credits
    else 0
  end
  into value
  from public.plan_entitlements
  where plan = lower(coalesce(_plan, 'free'));

  return coalesce(value, 0);
end;
$$;

create or replace function public.miradge_current_plan(_user_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  selected_plan text;
begin
  if _user_id is null then
    return 'free';
  end if;

  select lower(coalesce(plan, 'free'))
  into selected_plan
  from public.subscriptions
  where user_id = _user_id
    and status in ('active','trialing')
    and (current_period_end is null or current_period_end >= now());

  if selected_plan not in ('pro','max') then
    return 'free';
  end if;

  return selected_plan;
end;
$$;

create or replace function public.consume_credits(
  _subject text,
  _user_id uuid,
  _resource text,
  _units integer default 1,
  _metadata jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  period timestamptz := date_trunc('month', now());
  plan_name text := public.miradge_current_plan(_user_id);
  max_units integer := public.miradge_resource_limit(plan_name, _resource);
  current_used integer := 0;
  remaining integer;
begin
  if coalesce(_units, 0) <= 0 then
    return jsonb_build_object(
      'allowed', true,
      'plan', plan_name,
      'resource', _resource,
      'used', 0,
      'limit', max_units,
      'remaining', max_units
    );
  end if;

  if _resource not in ('requests','images','videos','audio_minutes','research','cowork') then
    return jsonb_build_object('allowed', false, 'reason', 'invalid_resource');
  end if;

  if max_units <= 0 then
    return jsonb_build_object(
      'allowed', false,
      'reason', 'credit_exhausted',
      'plan', plan_name,
      'resource', _resource,
      'used', 0,
      'limit', max_units,
      'remaining', 0
    );
  end if;

  perform pg_advisory_xact_lock(hashtextextended(coalesce(_subject,'unknown') || ':' || _resource || ':' || period::text, 0));

  insert into public.credit_usage(subject, period_start, resource, used)
  values (coalesce(_subject,'unknown'), period, _resource, 0)
  on conflict (subject, period_start, resource) do nothing;

  select used into current_used
  from public.credit_usage
  where subject = coalesce(_subject,'unknown')
    and period_start = period
    and resource = _resource
  for update;

  remaining := greatest(0, max_units - current_used);

  if current_used + _units > max_units then
    return jsonb_build_object(
      'allowed', false,
      'reason', 'credit_exhausted',
      'plan', plan_name,
      'resource', _resource,
      'used', current_used,
      'limit', max_units,
      'remaining', remaining
    );
  end if;

  update public.credit_usage
    set used = used + _units, updated_at = now()
  where subject = coalesce(_subject,'unknown')
    and period_start = period
    and resource = _resource;

  insert into public.credit_events(subject, user_id, resource, units, direction, plan, period_start, metadata)
  values (coalesce(_subject,'unknown'), _user_id, _resource, _units, 'debit', plan_name, period, coalesce(_metadata,'{}'::jsonb));

  return jsonb_build_object(
    'allowed', true,
    'plan', plan_name,
    'resource', _resource,
    'used', current_used + _units,
    'limit', max_units,
    'remaining', greatest(0, max_units - current_used - _units)
  );
end;
$$;

create or replace function public.refund_credits(
  _subject text,
  _user_id uuid,
  _resource text,
  _units integer,
  _metadata jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  period timestamptz := date_trunc('month', now());
  plan_name text := public.miradge_current_plan(_user_id);
  current_used integer := 0;
  new_used integer;
begin
  if coalesce(_units, 0) <= 0 then
    return jsonb_build_object('ok', true);
  end if;

  select used into current_used
  from public.credit_usage
  where subject = coalesce(_subject,'unknown')
    and period_start = period
    and resource = _resource
  for update;

  if not found then
    return jsonb_build_object('ok', true, 'used', 0);
  end if;

  new_used := greatest(0, current_used - _units);

  update public.credit_usage
    set used = new_used, updated_at = now()
  where subject = coalesce(_subject,'unknown')
    and period_start = period
    and resource = _resource;

  insert into public.credit_events(subject, user_id, resource, units, direction, plan, period_start, metadata)
  values (coalesce(_subject,'unknown'), _user_id, _resource, _units, 'refund', plan_name, period, coalesce(_metadata,'{}'::jsonb));

  return jsonb_build_object('ok', true, 'used', new_used, 'limit', public.miradge_resource_limit(plan_name, _resource));
end;
$$;

create or replace function public.peek_credits(
  _subject text,
  _user_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  period timestamptz := date_trunc('month', now());
  plan_name text := public.miradge_current_plan(_user_id);
begin
  return jsonb_build_object(
    'plan', plan_name,
    'period_start', period,
    'requests', jsonb_build_object('used', coalesce((select used from public.credit_usage where subject=_subject and period_start=period and resource='requests'),0), 'limit', public.miradge_resource_limit(plan_name,'requests')),
    'images', jsonb_build_object('used', coalesce((select used from public.credit_usage where subject=_subject and period_start=period and resource='images'),0), 'limit', public.miradge_resource_limit(plan_name,'images')),
    'videos', jsonb_build_object('used', coalesce((select used from public.credit_usage where subject=_subject and period_start=period and resource='videos'),0), 'limit', public.miradge_resource_limit(plan_name,'videos')),
    'audio_minutes', jsonb_build_object('used', coalesce((select used from public.credit_usage where subject=_subject and period_start=period and resource='audio_minutes'),0), 'limit', public.miradge_resource_limit(plan_name,'audio_minutes')),
    'research', jsonb_build_object('used', coalesce((select used from public.credit_usage where subject=_subject and period_start=period and resource='research'),0), 'limit', public.miradge_resource_limit(plan_name,'research')),
    'cowork', jsonb_build_object('used', coalesce((select used from public.credit_usage where subject=_subject and period_start=period and resource='cowork'),0), 'limit', public.miradge_resource_limit(plan_name,'cowork'))
  );
end;
$$;

revoke execute on function public.miradge_resource_limit(text,text) from public, anon, authenticated;
revoke execute on function public.miradge_current_plan(uuid) from public, anon, authenticated;
revoke execute on function public.consume_credits(text,uuid,text,integer,jsonb) from public, anon, authenticated;
revoke execute on function public.refund_credits(text,uuid,text,integer,jsonb) from public, anon, authenticated;
revoke execute on function public.peek_credits(text,uuid) from public, anon, authenticated;

grant execute on function public.miradge_resource_limit(text,text) to service_role;
grant execute on function public.miradge_current_plan(uuid) to service_role;
grant execute on function public.consume_credits(text,uuid,text,integer,jsonb) to service_role;
grant execute on function public.refund_credits(text,uuid,text,integer,jsonb) to service_role;
grant execute on function public.peek_credits(text,uuid) to service_role;
