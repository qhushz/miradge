-- Persist the account's preferred chat provider mode.
-- Also repair existing accounts with missing profile rows and create profiles for future signups.
-- Safe to run repeatedly in Supabase SQL Editor.

alter table public.profiles
  add column if not exists ai_mode text not null default 'normal';

alter table public.profiles
  drop constraint if exists profiles_ai_mode_check;

alter table public.profiles
  add constraint profiles_ai_mode_check
  check (ai_mode in ('normal', 'byo'));

comment on column public.profiles.ai_mode is
  'User preference for chat provider routing. Server must still authorize BYO access and never trust client mode values.';

-- Backfill any existing Auth users whose profile row is missing.
insert into public.profiles (id, email)
select u.id, u.email
from auth.users as u
on conflict (id) do nothing;

-- Keep profiles present for accounts created after this migration.
create or replace function public.miradge_handle_new_auth_user_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email)
  values (new.id, new.email)
  on conflict (id) do nothing;
  return new;
end;
$$;

revoke all on function public.miradge_handle_new_auth_user_profile() from public, anon, authenticated;

drop trigger if exists miradge_on_auth_user_created_profile on auth.users;
create trigger miradge_on_auth_user_created_profile
  after insert on auth.users
  for each row execute function public.miradge_handle_new_auth_user_profile();
