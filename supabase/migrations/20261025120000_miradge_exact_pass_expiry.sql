-- Paid MIRADGE passes must always have a concrete future expiry.
-- A NULL current_period_end must not turn a paid subscription into perpetual access.
create or replace function public.miradge_credit_plan(_user_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case
    when exists (
      select 1 from public.subscriptions
      where user_id = _user_id
        and status in ('active', 'trialing')
        and current_period_end > now()
        and lower(plan) = 'max'
    ) then 'max'
    when exists (
      select 1 from public.subscriptions
      where user_id = _user_id
        and status in ('active', 'trialing')
        and current_period_end > now()
        and lower(plan) = 'pro'
    ) then 'pro'
    when exists (
      select 1 from public.subscriptions
      where user_id = _user_id
        and status in ('active', 'trialing')
        and current_period_end > now()
        and lower(plan) = 'weekly'
    ) then 'weekly'
    when exists (
      select 1 from public.subscriptions
      where user_id = _user_id
        and status in ('active', 'trialing')
        and current_period_end > now()
        and lower(plan) = 'daily'
    ) then 'daily'
    else 'free'
  end
$$;

revoke execute on function public.miradge_credit_plan(uuid) from public, anon, authenticated;
grant execute on function public.miradge_credit_plan(uuid) to service_role;
