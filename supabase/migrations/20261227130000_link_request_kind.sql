-- A link code can now start a sign-in for the Android app or the Windows app.
ALTER TABLE public.app_link_requests
  ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'android' CHECK (kind IN ('android', 'desktop'));
