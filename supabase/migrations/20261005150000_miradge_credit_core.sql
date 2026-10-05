create table if not exists public.miradge_credit_plans (
  plan text primary key,
  request_credits integer not null,
  image_credits integer not null,
  video_credits integer not null,
  audio_minutes integer not null,
  research_credits integer not null,
  cowork_credits integer not null,
  updated_at timestamptz not null default now()
);

insert into public.miradge_credit_plans(plan,request_credits,image_credits,video_credits,audio_minutes,research_credits,cowork_credits)
values
('free',100,5,1,30,3,5),
('pro',2500,100,20,300,50,100),
('max',10000,500,100,1500,200,500)
on conflict(plan) do update set
 request_credits=excluded.request_credits,image_credits=excluded.image_credits,
 video_credits=excluded.video_credits,audio_minutes=excluded.audio_minutes,
 research_credits=excluded.research_credits,cowork_credits=excluded.cowork_credits,updated_at=now();

create table if not exists public.miradge_credit_usage (
  subject text not null,
  period_start timestamptz not null,
  resource text not null check(resource in ('requests','images','videos','audio_minutes','research','cowork')),
  used integer not null default 0,
  primary key(subject,period_start,resource)
);
create index if not exists miradge_credit_usage_lookup on public.miradge_credit_usage(subject,period_start);

create or replace function public.miradge_credit_plan(_user_id uuid)
returns text language sql stable security definer set search_path=public as $$
select case
 when exists(select 1 from public.subscriptions where user_id=_user_id and status in ('active','trialing') and (current_period_end is null or current_period_end >= now()) and lower(plan)='max') then 'max'
 when exists(select 1 from public.subscriptions where user_id=_user_id and status in ('active','trialing') and (current_period_end is null or current_period_end >= now()) and lower(plan)='pro') then 'pro'
 else 'free' end
$$;

create or replace function public.miradge_credit_limit(_plan text,_resource text)
returns integer language sql stable security definer set search_path=public as $$
select coalesce(case _resource
 when 'requests' then request_credits when 'images' then image_credits when 'videos' then video_credits
 when 'audio_minutes' then audio_minutes when 'research' then research_credits when 'cowork' then cowork_credits else 0 end,0)
from public.miradge_credit_plans where plan=lower(coalesce(_plan,'free'))
$$;

create or replace function public.miradge_consume_credit(_subject text,_user_id uuid,_resource text,_units integer)
returns jsonb language plpgsql security definer set search_path=public as $$
declare
 p timestamptz:=date_trunc('month',now());
 plan_name text:=public.miradge_credit_plan(_user_id);
 lim integer:=public.miradge_credit_limit(plan_name,_resource);
 used_now integer:=0;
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
$$;

create or replace function public.miradge_peek_credits(_subject text,_user_id uuid)
returns jsonb language plpgsql stable security definer set search_path=public as $$
declare p timestamptz:=date_trunc('month',now()); plan_name text:=public.miradge_credit_plan(_user_id);
begin
 return jsonb_build_object(
 'plan',plan_name,'periodStart',p,
 'requests',jsonb_build_object('used',coalesce((select used from public.miradge_credit_usage where subject=_subject and period_start=p and resource='requests'),0),'limit',public.miradge_credit_limit(plan_name,'requests')),
 'images',jsonb_build_object('used',coalesce((select used from public.miradge_credit_usage where subject=_subject and period_start=p and resource='images'),0),'limit',public.miradge_credit_limit(plan_name,'images')),
 'videos',jsonb_build_object('used',coalesce((select used from public.miradge_credit_usage where subject=_subject and period_start=p and resource='videos'),0),'limit',public.miradge_credit_limit(plan_name,'videos')),
 'audio_minutes',jsonb_build_object('used',coalesce((select used from public.miradge_credit_usage where subject=_subject and period_start=p and resource='audio_minutes'),0),'limit',public.miradge_credit_limit(plan_name,'audio_minutes')),
 'research',jsonb_build_object('used',coalesce((select used from public.miradge_credit_usage where subject=_subject and period_start=p and resource='research'),0),'limit',public.miradge_credit_limit(plan_name,'research')),
 'cowork',jsonb_build_object('used',coalesce((select used from public.miradge_credit_usage where subject=_subject and period_start=p and resource='cowork'),0),'limit',public.miradge_credit_limit(plan_name,'cowork'))
 );
end;
$$;

revoke execute on function public.miradge_credit_plan(uuid) from public,anon,authenticated;
revoke execute on function public.miradge_credit_limit(text,text) from public,anon,authenticated;
revoke execute on function public.miradge_consume_credit(text,uuid,text,integer) from public,anon,authenticated;
revoke execute on function public.miradge_peek_credits(text,uuid) from public,anon,authenticated;
grant execute on function public.miradge_credit_plan(uuid) to service_role;
grant execute on function public.miradge_credit_limit(text,text) to service_role;
grant execute on function public.miradge_consume_credit(text,uuid,text,integer) to service_role;
grant execute on function public.miradge_peek_credits(text,uuid) to service_role;
