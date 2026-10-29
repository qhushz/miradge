-- Legacy user-data tables were only meant for signed-in accounts, but retained
-- explicit grants for the unauthenticated anon role. Remove the unnecessary access
-- while preserving authenticated users' existing RLS-governed privileges.
REVOKE ALL PRIVILEGES ON TABLE
  public.agent_devices,
  public.agent_tasks,
  public.profiles,
  public.projects,
  public.subscriptions
FROM anon;
