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
