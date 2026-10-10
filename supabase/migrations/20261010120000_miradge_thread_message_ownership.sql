-- Harden conversation isolation against cross-thread message insertion and reads.
-- A message is accessible only when both its own owner and its parent thread owner
-- match the current authenticated user.
DROP POLICY IF EXISTS "own messages" ON public.messages;

CREATE POLICY "own messages" ON public.messages
  FOR ALL TO authenticated
  USING (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1
      FROM public.threads AS t
      WHERE t.id = messages.thread_id
        AND t.user_id = auth.uid()
    )
  )
  WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1
      FROM public.threads AS t
      WHERE t.id = messages.thread_id
        AND t.user_id = auth.uid()
    )
  );
