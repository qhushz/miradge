-- Repair the auth guard's rate-limit RPC used before signup/signin/password reset.
-- Resend delivers the email; Supabase Auth still owns credentials and OTP verification.
create table if not exists public.miradge_auth_attempt_limits (
  subject text primary key,
  window_started_at timestamptz not null default now(),
  attempts integer not null default 0,
  locked_until timestamptz
);

alter table public.miradge_auth_attempt_limits enable row level security;
revoke all on public.miradge_auth_attempt_limits from public, anon, authenticated;
grant all on public.miradge_auth_attempt_limits to service_role;

create or replace function public.consume_quota(
  _subject text,
  _per_minute integer,
  _free_limit integer,
  _lock_seconds integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_subject text := left(coalesce(nullif(trim(_subject), ''), 'unknown'), 180);
  v_now timestamptz := now();
  v_window_seconds integer := greatest(60, least(coalesce(_per_minute, 5) * 24, 3600));
  v_limit integer := greatest(1, least(coalesce(_free_limit, 5), 20));
  v_lock_seconds integer := greatest(30, least(coalesce(_lock_seconds, 120), 3600));
  v_row public.miradge_auth_attempt_limits%rowtype;
begin
  if _subject is null or length(trim(_subject)) = 0 then
    return jsonb_build_object('allowed', false, 'reason', 'invalid_subject');
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_subject, 0));

  insert into public.miradge_auth_attempt_limits(subject)
  values (v_subject)
  on conflict (subject) do nothing;

  select * into v_row
  from public.miradge_auth_attempt_limits
  where subject = v_subject
  for update;

  if v_row.locked_until is not null and v_row.locked_until > v_now then
    return jsonb_build_object('allowed', false, 'locked_until', v_row.locked_until);
  end if;

  if v_row.window_started_at + make_interval(secs => v_window_seconds) <= v_now then
    update public.miradge_auth_attempt_limits
    set window_started_at = v_now, attempts = 1, locked_until = null
    where subject = v_subject;
    return jsonb_build_object('allowed', true);
  end if;

  if v_row.attempts >= v_limit then
    update public.miradge_auth_attempt_limits
    set locked_until = v_now + make_interval(secs => v_lock_seconds)
    where subject = v_subject;
    return jsonb_build_object('allowed', false, 'locked_until', v_now + make_interval(secs => v_lock_seconds));
  end if;

  update public.miradge_auth_attempt_limits
  set attempts = attempts + 1, locked_until = null
  where subject = v_subject;

  return jsonb_build_object('allowed', true);
end;
$$;

revoke execute on function public.consume_quota(text, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.consume_quota(text, integer, integer, integer) to service_role;
