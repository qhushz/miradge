-- Persist the account's preferred chat provider mode.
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
