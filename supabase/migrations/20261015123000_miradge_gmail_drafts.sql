CREATE TABLE public.miradge_gmail_drafts (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  google_email TEXT NOT NULL,
  gmail_draft_id TEXT NOT NULL,
  recipient_email TEXT NOT NULL,
  subject TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at TIMESTAMPTZ,
  UNIQUE (user_id, gmail_draft_id)
);

CREATE INDEX miradge_gmail_drafts_user_created_idx
  ON public.miradge_gmail_drafts (user_id, created_at DESC);

ALTER TABLE public.miradge_gmail_drafts ENABLE ROW LEVEL SECURITY;

-- Application access is through the server-only Supabase admin client.
-- Do not grant the authenticated or anon roles direct access to draft records.
GRANT ALL ON public.miradge_gmail_drafts TO service_role;
