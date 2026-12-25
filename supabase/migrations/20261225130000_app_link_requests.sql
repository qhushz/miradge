-- Short-lived codes that let an app show "enter this code at miradge.in/link" instead of relying on a browser
-- jump-back. Only the server (service role) touches this table.
create table if not exists public.app_link_requests (
  code text primary key,
  challenge text not null check (challenge ~ '^[A-Za-z0-9_-]{43}$'),
  state text not null check (state ~ '^[A-Za-z0-9_-]{40,64}$'),
  expires_at timestamptz not null default (now() + interval '10 minutes'),
  created_at timestamptz not null default now()
);
alter table public.app_link_requests enable row level security;
revoke all on public.app_link_requests from public, anon, authenticated;
create index if not exists app_link_requests_expires_idx on public.app_link_requests (expires_at);
