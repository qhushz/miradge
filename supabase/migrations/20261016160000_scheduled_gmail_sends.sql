CREATE TABLE IF NOT EXISTS public.scheduled_gmail_sends (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  google_email TEXT NOT NULL,
  recipient_email TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  send_at TIMESTAMPTZ NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'UTC',
  status TEXT NOT NULL DEFAULT 'scheduled'
    CHECK (status IN ('scheduled', 'sending', 'sent', 'failed', 'cancelled')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  gmail_message_id TEXT,
  last_error TEXT,
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS scheduled_gmail_sends_due_idx
  ON public.scheduled_gmail_sends (send_at)
  WHERE status = 'scheduled';

CREATE INDEX IF NOT EXISTS scheduled_gmail_sends_user_created_idx
  ON public.scheduled_gmail_sends (user_id, created_at DESC);

ALTER TABLE public.scheduled_gmail_sends ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.scheduled_gmail_sends FROM anon, authenticated;
GRANT ALL ON public.scheduled_gmail_sends TO service_role;
