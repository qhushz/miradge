
ALTER TABLE public.threads ADD COLUMN user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.messages ADD COLUMN user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE;

DELETE FROM public.messages WHERE user_id IS NULL;
DELETE FROM public.threads WHERE user_id IS NULL;

ALTER TABLE public.threads ALTER COLUMN user_id SET NOT NULL;
ALTER TABLE public.messages ALTER COLUMN user_id SET NOT NULL;

ALTER TABLE public.threads DROP COLUMN IF EXISTS device_id;
ALTER TABLE public.messages DROP COLUMN IF EXISTS device_id;

DROP POLICY IF EXISTS "device threads access" ON public.threads;
DROP POLICY IF EXISTS "device messages access" ON public.messages;

REVOKE ALL ON public.threads FROM anon;
REVOKE ALL ON public.messages FROM anon;

CREATE INDEX IF NOT EXISTS idx_threads_user ON public.threads(user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_user ON public.messages(user_id, created_at ASC);

CREATE POLICY "own threads" ON public.threads FOR ALL TO authenticated
  USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "own messages" ON public.messages FOR ALL TO authenticated
  USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
