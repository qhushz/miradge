-- MIRADGE workspace foundation: files, artifacts, memory, schedules, activity.
create table if not exists public.project_files (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid references public.projects(id) on delete set null,
  name text not null,
  mime_type text not null default 'text/plain',
  size_bytes bigint not null default 0,
  content text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists project_files_user_updated_idx on public.project_files(user_id, updated_at desc);
create index if not exists project_files_project_idx on public.project_files(project_id);

create table if not exists public.artifacts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid references public.projects(id) on delete set null,
  title text not null,
  kind text not null default 'document'
    check (kind in ('document','report','note','data','code')),
  content text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists artifacts_user_updated_idx on public.artifacts(user_id, updated_at desc);
create index if not exists artifacts_project_idx on public.artifacts(project_id);

create table if not exists public.memories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid references public.projects(id) on delete cascade,
  scope text not null default 'global' check (scope in ('global','project')),
  content text not null,
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists memories_user_updated_idx on public.memories(user_id, updated_at desc);
create index if not exists memories_project_idx on public.memories(project_id);

create table if not exists public.scheduled_agents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  goal text not null,
  schedule_type text not null default 'daily' check (schedule_type in ('hourly','daily','weekly')),
  enabled boolean not null default true,
  last_run_at timestamptz,
  next_run_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists scheduled_agents_due_idx on public.scheduled_agents(enabled, next_run_at);
create index if not exists scheduled_agents_user_idx on public.scheduled_agents(user_id, updated_at desc);

create table if not exists public.activity_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  category text not null,
  action text not null,
  summary text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists activity_log_user_created_idx on public.activity_log(user_id, created_at desc);

do $$
begin
  execute 'revoke all on table public.project_files from anon';
  execute 'revoke all on table public.artifacts from anon';
  execute 'revoke all on table public.memories from anon';
  execute 'revoke all on table public.scheduled_agents from anon';
  execute 'revoke all on table public.activity_log from anon';
  execute 'grant select, insert, update, delete on table public.project_files to authenticated';
  execute 'grant select, insert, update, delete on table public.artifacts to authenticated';
  execute 'grant select, insert, update, delete on table public.memories to authenticated';
  execute 'grant select, insert, update, delete on table public.scheduled_agents to authenticated';
  execute 'grant select on table public.activity_log to authenticated';
  execute 'grant all on table public.project_files to service_role';
  execute 'grant all on table public.artifacts to service_role';
  execute 'grant all on table public.memories to service_role';
  execute 'grant all on table public.scheduled_agents to service_role';
  execute 'grant all on table public.activity_log to service_role';
end $$;

alter table public.project_files enable row level security;
alter table public.artifacts enable row level security;
alter table public.memories enable row level security;
alter table public.scheduled_agents enable row level security;
alter table public.activity_log enable row level security;

drop policy if exists "own project files" on public.project_files;
create policy "own project files" on public.project_files for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

drop policy if exists "own artifacts" on public.artifacts;
create policy "own artifacts" on public.artifacts for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

drop policy if exists "own memories" on public.memories;
create policy "own memories" on public.memories for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

drop policy if exists "own scheduled agents" on public.scheduled_agents;
create policy "own scheduled agents" on public.scheduled_agents for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

drop policy if exists "own activity log" on public.activity_log;
create policy "own activity log" on public.activity_log for select to authenticated
  using ((select auth.uid()) = user_id);
