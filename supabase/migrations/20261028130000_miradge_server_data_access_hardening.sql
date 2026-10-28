-- Tighten access to server-managed MIRADGE data.
-- These tables have no RLS policies and are accessed through server routes.
ALTER TABLE public.miradge_credit_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.miradge_credit_usage ENABLE ROW LEVEL SECURITY;

REVOKE ALL PRIVILEGES ON TABLE
  public.google_connections,
  public.mcp_connections,
  public.miradge_auth_attempt_limits,
  public.miradge_byo_passes,
  public.miradge_byo_payments,
  public.miradge_byo_rate_limits,
  public.miradge_gmail_drafts,
  public.miradge_internal_cron_tokens,
  public.miradge_research_jobs,
  public.miradge_vault_credentials,
  public.miradge_vault_verify_limits,
  public.scheduled_gmail_sends,
  public.usage_counters,
  public.user_push_subscriptions,
  public.miradge_credit_plans,
  public.miradge_credit_usage
FROM PUBLIC, anon, authenticated;

-- Privileged RPCs are callable only by the trusted server service role.
REVOKE ALL ON FUNCTION public.miradge_vault_save(uuid, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.miradge_vault_get_secret(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.miradge_vault_delete(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.miradge_activate_byo_pass(text, text, integer, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.miradge_consume_byo_rate(uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.miradge_consume_vault_verify_rate(uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.miradge_consume_vault_verify_rate_weighted(uuid, integer, integer) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.miradge_vault_save(uuid, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.miradge_vault_get_secret(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.miradge_vault_delete(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.miradge_activate_byo_pass(text, text, integer, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.miradge_consume_byo_rate(uuid, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.miradge_consume_vault_verify_rate(uuid, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.miradge_consume_vault_verify_rate_weighted(uuid, integer, integer) TO service_role;
