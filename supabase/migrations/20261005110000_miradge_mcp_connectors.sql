-- User-managed remote MCP connectors.
create table if not exists public.mcp_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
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
create index if not exists mcp_connections_user_idx on public.mcp_connections(user_id, updated_at desc);
alter table public.mcp_connections enable row level security;
revoke all on public.mcp_connections from anon, authenticated;
grant all on public.mcp_connections to service_role;
