create table if not exists public.miradge_research_jobs (
  id uuid primary key default gen_random_uuid(),
  interaction_id text not null unique,
  subject text not null,
  status text not null default 'started' check (status in ('started','completed','failed','expired')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 minutes')
);

create index if not exists miradge_research_jobs_subject_idx
  on public.miradge_research_jobs(subject, created_at desc);

alter table public.miradge_research_jobs enable row level security;
revoke all on public.miradge_research_jobs from anon, authenticated;
grant all on public.miradge_research_jobs to service_role;
