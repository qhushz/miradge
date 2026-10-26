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
  check ((plan = 'byo_daily' and amount_paise = 300) or (plan = 'byo_weekly' and amount_paise = 2100) or (plan = 'byo_monthly' and amount_paise = 8400))
);
alter table public.miradge_byo_payments enable row level security;
revoke all on table public.miradge_byo_payments from public, anon, authenticated;
grant all on table public.miradge_byo_payments to service_role;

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

create table if not exists public.miradge_byo_rate_limits (
  user_id uuid primary key references auth.users(id) on delete cascade,
  window_start timestamptz not null,
  request_count integer not null default 0 check (request_count >= 0),
  updated_at timestamptz not null default pg_catalog.now()
);
alter table public.miradge_byo_rate_limits enable row level security;
revoke all on table public.miradge_byo_rate_limits from public, anon, authenticated;
grant all on table public.miradge_byo_rate_limits to service_role;
