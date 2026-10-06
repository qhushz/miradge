create table if not exists public.mcp_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  endpoint_url text not null,
  auth_type text not null default 'none' check (auth_type in ('none','bearer')),
  auth_secret_encrypted text,
  status text not null default 'disconnected' check (status in ('connected','disconnected','error')),
  server_info jsonb not null default '{}'::jsonb,
  tools jsonb not null default '[]'::jsonb,
  last_error text,
  last_checked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists mcp_connections_user_idx
  on public.mcp_connections(user_id, updated_at desc);

alter table public.mcp_connections enable row level security;

revoke all on public.mcp_connections from anon, authenticated;
grant all on public.mcp_connections to service_role;

-- Credit plan/accounting tables are service-only; clients must never read or write
-- the monthly ledger or mutate allowances directly.
revoke all on public.miradge_credit_plans from anon, authenticated;
revoke all on public.miradge_credit_usage from anon, authenticated;
grant all on public.miradge_credit_plans to service_role;
grant all on public.miradge_credit_usage to service_role;
