-- Support traces uploaded by the Android app (no tokens, passwords or query strings). Written by the server only.
CREATE TABLE IF NOT EXISTS public.app_diagnostics (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  install_id TEXT NOT NULL,
  app_version TEXT NOT NULL DEFAULT '',
  device TEXT NOT NULL DEFAULT '',
  log TEXT NOT NULL
);
ALTER TABLE public.app_diagnostics ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_diagnostics FROM PUBLIC, anon, authenticated;
CREATE INDEX IF NOT EXISTS app_diagnostics_install_created_idx ON public.app_diagnostics (install_id, created_at DESC);
