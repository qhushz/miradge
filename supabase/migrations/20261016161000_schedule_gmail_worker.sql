CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

CREATE TABLE IF NOT EXISTS public.miradge_internal_cron_tokens (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  enabled BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.miradge_internal_cron_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.miradge_internal_cron_tokens FROM anon, authenticated;
GRANT ALL ON public.miradge_internal_cron_tokens TO service_role;

DO $$
DECLARE
  generated_secret TEXT;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.miradge_internal_cron_tokens WHERE enabled = true
  ) THEN
    generated_secret := encode(extensions.gen_random_bytes(32), 'hex');
    INSERT INTO public.miradge_internal_cron_tokens (token_hash)
    VALUES (encode(extensions.digest(generated_secret, 'sha256'), 'hex'));

    PERFORM vault.create_secret(
      generated_secret,
      'miradge_scheduled_gmail_cron_token',
      'Internal authorization for Supabase Cron to invoke MIRADGE scheduled jobs'
    );
  END IF;
END
$$;

SELECT cron.unschedule(jobid)
FROM cron.job
WHERE jobname = 'miradge-scheduled-gmail-dispatch';

SELECT cron.schedule(
  'miradge-scheduled-gmail-dispatch',
  '* * * * *',
  $cron$
    SELECT net.http_get(
      url := 'https://miradge-n2zt.vercel.app/api/cron',
      headers := jsonb_build_object(
        'Authorization',
        'Bearer ' || (
          SELECT decrypted_secret
          FROM vault.decrypted_secrets
          WHERE name = 'miradge_scheduled_gmail_cron_token'
          ORDER BY created_at DESC
          LIMIT 1
        )
      ),
      timeout_milliseconds := 10000
    );
  $cron$
);
