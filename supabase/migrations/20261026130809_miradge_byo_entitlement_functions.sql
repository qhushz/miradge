create or replace function public.miradge_consume_byo_rate(_user_id uuid, _limit integer default 20)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  _count integer;
  _window timestamptz := pg_catalog.date_trunc('minute', pg_catalog.now());
  _safe_limit integer := greatest(1, least(coalesce(_limit, 20), 60));
begin
  if _user_id is null then raise exception 'BYO rate-limit user is required' using errcode = '22023'; end if;
  insert into public.miradge_byo_rate_limits as current_limit (user_id, window_start, request_count, updated_at)
  values (_user_id, _window, 1, pg_catalog.now())
  on conflict (user_id) do update
    set window_start = excluded.window_start,
        request_count = case when current_limit.window_start = excluded.window_start then current_limit.request_count + 1 else 1 end,
        updated_at = excluded.updated_at
  returning request_count into _count;
  return _count <= _safe_limit;
end; $$;
revoke all on function public.miradge_consume_byo_rate(uuid,integer) from public, anon, authenticated;
grant execute on function public.miradge_consume_byo_rate(uuid,integer) to service_role;

create or replace function public.miradge_activate_byo_pass(_payment_link_id text, _payment_id text, _amount_paid integer, _currency text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare _payment public.miradge_byo_payments%rowtype; _end timestamptz;
begin
  select * into _payment from public.miradge_byo_payments where razorpay_payment_link_id = _payment_link_id for update;
  if not found then raise exception 'Unknown BYO payment link' using errcode = '22023'; end if;
  if _payment.status = 'paid' then return pg_catalog.jsonb_build_object('ok', true, 'already_activated', true, 'user_id', _payment.user_id, 'plan', _payment.plan); end if;
  if _payment.status <> 'pending' or _amount_paid is null or _amount_paid <> _payment.amount_paise or _currency is null or _currency <> _payment.currency or _payment_id is null or pg_catalog.length(_payment_id) < 5 then
    raise exception 'BYO payment details do not match the pending checkout' using errcode = '22023';
  end if;
  _end := case _payment.plan
    when 'byo_daily' then pg_catalog.now() + interval '24 hours'
    when 'byo_weekly' then pg_catalog.now() + interval '7 days'
    when 'byo_monthly' then pg_catalog.now() + interval '1 month'
    else null
  end;
  if _end is null then raise exception 'Unsupported BYO pass plan' using errcode = '22023'; end if;
  insert into public.miradge_byo_passes (user_id,status,plan,current_period_end,updated_at)
  values (_payment.user_id,'active',_payment.plan,_end,pg_catalog.now())
  on conflict (user_id) do update set status='active',plan=excluded.plan,current_period_end=excluded.current_period_end,updated_at=excluded.updated_at;
  update public.miradge_byo_payments set status='paid',razorpay_payment_id=_payment_id,paid_at=pg_catalog.now(),expires_at=_end,updated_at=pg_catalog.now() where id=_payment.id;
  return pg_catalog.jsonb_build_object('ok',true,'already_activated',false,'user_id',_payment.user_id,'plan',_payment.plan,'expires_at',_end);
end; $$;
revoke all on function public.miradge_activate_byo_pass(text,text,integer,text) from public, anon, authenticated;
grant execute on function public.miradge_activate_byo_pass(text,text,integer,text) to service_role;
