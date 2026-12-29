-- Phone <-> PC file send. Files live in a PRIVATE bucket and are only reached through short-lived signed URLs
-- minted by /api/agent/transfer (server side, after checking the caller's paired device). Nothing is public.
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('miradge-transfers', 'miradge-transfers', false, 26214400)
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = 26214400;

CREATE TABLE IF NOT EXISTS public.miradge_transfers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  from_device uuid NOT NULL,
  to_device uuid NOT NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  size bigint NOT NULL CHECK (size BETWEEN 1 AND 26214400),
  mime text NOT NULL DEFAULT 'application/octet-stream',
  status text NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading', 'ready', 'received', 'expired')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '24 hours'
);
ALTER TABLE public.miradge_transfers ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own transfers readable" ON public.miradge_transfers FOR SELECT TO authenticated USING (auth.uid() = user_id);
-- No insert/update/delete policies: only the server (service role) writes.
CREATE INDEX IF NOT EXISTS miradge_transfers_to_idx ON public.miradge_transfers (to_device, status);
