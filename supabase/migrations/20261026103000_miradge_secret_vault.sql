-- MIRADGE Secret Vault: encrypted provider credentials with service-only access.
-- Credentials are encrypted by Supabase Vault; the app table stores only a Vault secret UUID and masked metadata.

create table if not exists public.miradge_vault_credentials (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('openai','gemini','deepseek','mistral','groq','openrouter','cerebras')),
  secret_id uuid not null unique,
  key_hint text not null check (length(key_hint) <= 4),
  verified_at timestamptz not null default pg_catalog.now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, provider)
);

alter table public.miradge_vault_credentials enable row level security;
revoke all on table public.miradge_vault_credentials from public, anon, authenticated;
grant all on table public.miradge_vault_credentials to service_role;

create or replace function public.miradge_vault_save(
  _user_id uuid,
  _provider text,
  _api_key text,
  _key_hint text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  _old_secret_id uuid;
  _new_secret_id uuid;
  _saved public.miradge_vault_credentials%rowtype;
begin
  if _user_id is null or _provider is null or _provider not in ('openai','gemini','deepseek','mistral','groq','openrouter','cerebras')
     or _api_key is null or pg_catalog.length(_api_key) < 8 or pg_catalog.length(_api_key) > 4096
     or _key_hint is null or pg_catalog.length(_key_hint) > 4 then
    raise exception 'Invalid vault credential input' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(_user_id::text || ':' || _provider, 0));

  select secret_id into _old_secret_id
  from public.miradge_vault_credentials
  where user_id = _user_id and provider = _provider
  for update;

  _new_secret_id := vault.create_secret(
    _api_key,
    null,
    'MIRADGE BYO credential; owner=' || _user_id::text || '; provider=' || _provider,
    null
  );

  insert into public.miradge_vault_credentials (user_id, provider, secret_id, key_hint, verified_at, created_at, updated_at)
  values (_user_id, _provider, _new_secret_id, _key_hint, now(), now(), now())
  on conflict (user_id, provider) do update
    set secret_id = excluded.secret_id,
        key_hint = excluded.key_hint,
        verified_at = now(),
        updated_at = now()
  returning * into _saved;

  if _old_secret_id is not null and _old_secret_id <> _new_secret_id then
    delete from vault.secrets where id = _old_secret_id;
  end if;

  return pg_catalog.jsonb_build_object(
    'id', _saved.id,
    'provider', _saved.provider,
    'key_hint', _saved.key_hint,
    'verified_at', _saved.verified_at,
    'created_at', _saved.created_at,
    'updated_at', _saved.updated_at
  );
end;
$$;

create or replace function public.miradge_vault_get_secret(
  _user_id uuid,
  _provider text
) returns text
language sql
stable
security definer
set search_path = ''
as $$
  select ds.decrypted_secret
  from public.miradge_vault_credentials c
  join vault.decrypted_secrets ds on ds.id = c.secret_id
  where c.user_id = _user_id and c.provider = _provider
  limit 1;
$$;

create or replace function public.miradge_vault_delete(
  _user_id uuid,
  _provider text
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  _secret_id uuid;
begin
  delete from public.miradge_vault_credentials
  where user_id = _user_id and provider = _provider
  returning secret_id into _secret_id;

  if _secret_id is null then
    return false;
  end if;

  return true;
end;
$$;

create or replace function public.miradge_vault_cleanup_secret()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from vault.secrets where id = old.secret_id;
  return old;
end;
$$;

drop trigger if exists miradge_vault_cleanup_secret on public.miradge_vault_credentials;
create trigger miradge_vault_cleanup_secret
after delete on public.miradge_vault_credentials
for each row execute function public.miradge_vault_cleanup_secret();

revoke all on function public.miradge_vault_save(uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.miradge_vault_get_secret(uuid, text) from public, anon, authenticated;
revoke all on function public.miradge_vault_delete(uuid, text) from public, anon, authenticated;
revoke all on function public.miradge_vault_cleanup_secret() from public, anon, authenticated;
grant execute on function public.miradge_vault_save(uuid, text, text, text) to service_role;
grant execute on function public.miradge_vault_get_secret(uuid, text) to service_role;
grant execute on function public.miradge_vault_delete(uuid, text) to service_role;


-- Per-user Razorpay payment links for BYO passes. Static public payment links cannot
-- securely bind a purchase to the authenticated MIRADGE account.
create table if not exists public.miradge_byo_payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  plan text not null check (plan in ('byo_daily','byo_weekly','byo_monthly')),
  amount_paise integer not null,
  currency text not null default 'INR' check (currency = 'INR'),
  razorpay_payment_link_id text not null unique,
  razorpay_payment_id text unique,
  short_url text not null,
  status text not null default 'pending' check (status in ('pending','paid','expired','cancelled')),
  paid_at timestamptz,
  expires_at timestamptz,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  check (
    (plan = 'byo_daily' and amount_paise = 300) or
    (plan = 'byo_weekly' and amount_paise = 2100) or
    (plan = 'byo_monthly' and amount_paise = 8400)
  )
);

alter table public.miradge_byo_payments enable row level security;
revoke all on table public.miradge_byo_payments from public, anon, authenticated;
grant all on table public.miradge_byo_payments to service_role;

-- Keep BYO entitlements separate from standard subscriptions/credit plans.
create table if not exists public.miradge_byo_passes (
  user_id uuid primary key references auth.users(id) on delete cascade,
  status text not null default 'inactive' check (status in ('active','inactive','expired')),
  plan text not null check (plan in ('byo_daily','byo_weekly','byo_monthly')),
  current_period_end timestamptz,
  updated_at timestamptz not null default pg_catalog.now()
);

alter table public.miradge_byo_passes enable row level security;
revoke all on table public.miradge_byo_passes from public, anon, authenticated;
grant all on table public.miradge_byo_passes to service_role;

-- Atomic per-user BYO rate limiter: one rolling minute window per user.
create table if not exists public.miradge_byo_rate_limits (
  user_id uuid primary key references auth.users(id) on delete cascade,
  window_start timestamptz not null,
  request_count integer not null default 0 check (request_count >= 0),
  updated_at timestamptz not null default pg_catalog.now()
);

alter table public.miradge_byo_rate_limits enable row level security;
revoke all on table public.miradge_byo_rate_limits from public, anon, authenticated;
grant all on table public.miradge_byo_rate_limits to service_role;

create or replace function public.miradge_consume_byo_rate(
  _user_id uuid,
  _limit integer default 20
) returns boolean
language plpgsql
security definer
set search_path = ''
as $
declare
  _count integer;
  _window timestamptz := pg_catalog.date_trunc('minute', pg_catalog.now());
  _safe_limit integer := greatest(1, least(coalesce(_limit, 20), 60));
begin
  if _user_id is null then
    raise exception 'BYO rate-limit user is required' using errcode = '22023';
  end if;

  insert into public.miradge_byo_rate_limits (user_id, window_start, request_count, updated_at)
  values (_user_id, _window, 1, pg_catalog.now())
  on conflict (user_id) do update
    set window_start = excluded.window_start,
        request_count = case
          when public.miradge_byo_rate_limits.window_start = excluded.window_start
            then public.miradge_byo_rate_limits.request_count + 1
          else 1
        end,
        updated_at = excluded.updated_at
  returning request_count into _count;

  return _count <= _safe_limit;
end;
$;

revoke all on function public.miradge_consume_byo_rate(uuid, integer) from public, anon, authenticated;
grant execute on function public.miradge_consume_byo_rate(uuid, integer) to service_role;

create or replace function public.miradge_activate_byo_pass(
  _payment_link_id text,
  _payment_id text,
  _amount_paid integer,
  _currency text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  _payment public.miradge_byo_payments%rowtype;
  _end timestamptz;
begin
  select * into _payment
  from public.miradge_byo_payments
  where razorpay_payment_link_id = _payment_link_id
  for update;

  if not found then
    raise exception 'Unknown BYO payment link' using errcode = '22023';
  end if;

  if _payment.status = 'paid' then
    return pg_catalog.jsonb_build_object('ok', true, 'already_activated', true, 'user_id', _payment.user_id, 'plan', _payment.plan);
  end if;

  if _payment.status <> 'pending'
     or _amount_paid is null
     or _amount_paid <> _payment.amount_paise
     or _currency is null
     or _currency <> _payment.currency
     or _payment_id is null or pg_catalog.length(_payment_id) < 5 then
    raise exception 'BYO payment details do not match the pending checkout' using errcode = '22023';
  end if;

  _end := case _payment.plan
    when 'byo_daily' then pg_catalog.now() + interval '24 hours'
    when 'byo_weekly' then pg_catalog.now() + interval '7 days'
    when 'byo_monthly' then pg_catalog.now() + interval '1 month'
    else null
  end;

  if _end is null then
    raise exception 'Unsupported BYO pass plan' using errcode = '22023';
  end if;

  insert into public.miradge_byo_passes (user_id, status, plan, current_period_end, updated_at)
  values (_payment.user_id, 'active', _payment.plan, _end, pg_catalog.now())
  on conflict (user_id) do update
    set status = 'active',
        plan = excluded.plan,
        current_period_end = excluded.current_period_end,
        updated_at = excluded.updated_at;

  update public.miradge_byo_payments
  set status = 'paid',
      razorpay_payment_id = _payment_id,
      paid_at = pg_catalog.now(),
      expires_at = _end,
      updated_at = pg_catalog.now()
  where id = _payment.id;

  return pg_catalog.jsonb_build_object('ok', true, 'already_activated', false, 'user_id', _payment.user_id, 'plan', _payment.plan, 'expires_at', _end);
end;
$$;

revoke all on function public.miradge_activate_byo_pass(text, text, integer, text) from public, anon, authenticated;
grant execute on function public.miradge_activate_byo_pass(text, text, integer, text) to service_role;
