-- Align server-side credit entitlements with the launch pricing shown in MIRADGE.
-- Task credits = chat + agent/Cowork work. Image credits are separate.
insert into public.miradge_credit_plans(
  plan,request_credits,image_credits,video_credits,audio_minutes,research_credits,cowork_credits
)
values
  ('free',100,3,0,30,3,5),
  ('daily',300,3,0,60,10,15),
  ('weekly',1800,10,0,240,25,50),
  ('pro',7500,50,0,600,100,250),
  ('max',12000,100,0,1200,200,500)
on conflict(plan) do update set
  request_credits=excluded.request_credits,
  image_credits=excluded.image_credits,
  video_credits=excluded.video_credits,
  audio_minutes=excluded.audio_minutes,
  research_credits=excluded.research_credits,
  cowork_credits=excluded.cowork_credits,
  updated_at=now();

create or replace function public.miradge_credit_plan(_user_id uuid)
returns text language sql stable security definer set search_path=public as $$
select case
 when exists(
   select 1 from public.subscriptions
   where user_id=_user_id
     and status in ('active','trialing')
     and (current_period_end is null or current_period_end >= now())
     and lower(plan)='max'
 ) then 'max'
 when exists(
   select 1 from public.subscriptions
   where user_id=_user_id
     and status in ('active','trialing')
     and (current_period_end is null or current_period_end >= now())
     and lower(plan)='pro'
 ) then 'pro'
 when exists(
   select 1 from public.subscriptions
   where user_id=_user_id
     and status in ('active','trialing')
     and (current_period_end is null or current_period_end >= now())
     and lower(plan)='weekly'
 ) then 'weekly'
 when exists(
   select 1 from public.subscriptions
   where user_id=_user_id
     and status in ('active','trialing')
     and (current_period_end is null or current_period_end >= now())
     and lower(plan)='daily'
 ) then 'daily'
 else 'free'
end
$$;

revoke execute on function public.miradge_credit_plan(uuid) from public,anon,authenticated;
grant execute on function public.miradge_credit_plan(uuid) to service_role;
