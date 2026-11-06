-- Account-bound MIRADGE standard plan checkout fulfillment.
create table if not exists public.miradge_plan_payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  plan text not null check (plan in ('daily','weekly','pro','max')),
  amount_paise integer not null check (amount_paise > 0),
  currency text not null default 'INR' check (currency = 'INR'),
  razorpay_payment_link_id text not null unique,
  razorpay_payment_id text unique,
  short_url text not null,
  status text not null default 'pending' check (status in ('pending','paid','failed','expired')),
  paid_at timestamptz,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.miradge_plan_payments enable row level security;
revoke all on table public.miradge_plan_payments from public, anon, authenticated;
grant all on table public.miradge_plan_payments to service_role;

create or replace function public.miradge_activate_plan_payment(
  _payment_link_id text, _payment_id text, _amount_paid integer, _currency text
)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare _payment public.miradge_plan_payments%rowtype; _end timestamptz;
begin
  select * into _payment from public.miradge_plan_payments
   where razorpay_payment_link_id = _payment_link_id for update;
  if not found then raise exception 'Unknown MIRADGE plan payment link' using errcode = '22023'; end if;
  if _payment.status = 'paid' then
    if _payment.razorpay_payment_id is distinct from _payment_id
       or _amount_paid is distinct from _payment.amount_paise
       or _currency is distinct from _payment.currency then
      raise exception 'MIRADGE payment replay does not match the original payment' using errcode = '22023';
    end if;
    return pg_catalog.jsonb_build_object('ok',true,'already_activated',true,'user_id',_payment.user_id,'plan',_payment.plan,'expires_at',_payment.expires_at);
  end if;
  if _payment.status <> 'pending' or _payment_id is null or pg_catalog.length(_payment_id) < 5
     or _amount_paid is distinct from _payment.amount_paise or _currency is distinct from _payment.currency then
    raise exception 'MIRADGE payment details do not match pending checkout' using errcode = '22023';
  end if;
  _end := case _payment.plan
    when 'daily' then pg_catalog.now() + interval '24 hours'
    when 'weekly' then pg_catalog.now() + interval '7 days'
    when 'pro' then pg_catalog.now() + interval '1 month'
    when 'max' then pg_catalog.now() + interval '1 month'
    else null end;
  if _end is null then raise exception 'Unsupported MIRADGE plan' using errcode = '22023'; end if;
  insert into public.subscriptions(user_id,status,plan,current_period_end,updated_at)
  values(_payment.user_id,'active',_payment.plan,_end,pg_catalog.now())
  on conflict(user_id) do update set status='active',plan=excluded.plan,current_period_end=excluded.current_period_end,updated_at=excluded.updated_at;
  update public.miradge_plan_payments set status='paid',razorpay_payment_id=_payment_id,paid_at=pg_catalog.now(),expires_at=_end,updated_at=pg_catalog.now() where id=_payment.id;
  return pg_catalog.jsonb_build_object('ok',true,'already_activated',false,'user_id',_payment.user_id,'plan',_payment.plan,'expires_at',_end);
end;
$function$;
revoke all on function public.miradge_activate_plan_payment(text,text,integer,text) from public,anon,authenticated;
grant execute on function public.miradge_activate_plan_payment(text,text,integer,text) to service_role;
