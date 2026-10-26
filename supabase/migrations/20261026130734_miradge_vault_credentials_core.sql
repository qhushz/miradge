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
