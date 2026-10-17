CREATE TABLE IF NOT EXISTS public.user_push_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  endpoint text NOT NULL UNIQUE,
  p256dh text NOT NULL,
  auth text NOT NULL,
  expiration_time bigint,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS user_push_subscriptions_user_id_idx
  ON public.user_push_subscriptions (user_id);

ALTER TABLE public.user_push_subscriptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.user_push_subscriptions FROM anon, authenticated;
GRANT ALL ON TABLE public.user_push_subscriptions TO service_role;

CREATE OR REPLACE FUNCTION public.miradge_webpush_vapid_config()
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'publicKey', max(decrypted_secret) FILTER (WHERE name = 'miradge_webpush_vapid_public'),
    'privateKey', max(decrypted_secret) FILTER (WHERE name = 'miradge_webpush_vapid_private'),
    'subject', max(decrypted_secret) FILTER (WHERE name = 'miradge_webpush_vapid_subject')
  )
  FROM vault.decrypted_secrets
  WHERE name IN (
    'miradge_webpush_vapid_public',
    'miradge_webpush_vapid_private',
    'miradge_webpush_vapid_subject'
  );
$$;

REVOKE ALL ON FUNCTION public.miradge_webpush_vapid_config() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.miradge_webpush_vapid_config() TO service_role;