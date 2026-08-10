CREATE TABLE public.profiles (
  id UUID NOT NULL PRIMARY KEY,
  email TEXT,
  terms_accepted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE ON public.profiles TO authenticated;
GRANT ALL ON public.profiles TO service_role;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own profile" ON public.profiles FOR ALL TO authenticated USING (auth.uid() = id) WITH CHECK (auth.uid() = id);

CREATE TABLE public.usage_counters (
  subject TEXT NOT NULL PRIMARY KEY,
  minute_start TIMESTAMPTZ,
  minute_count INT NOT NULL DEFAULT 0,
  window_count INT NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT ALL ON public.usage_counters TO service_role;
ALTER TABLE public.usage_counters ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.subscriptions (
  user_id UUID NOT NULL PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'inactive',
  plan TEXT NOT NULL DEFAULT 'free',
  current_period_end TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT ON public.subscriptions TO authenticated;
GRANT ALL ON public.subscriptions TO service_role;
ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own subscription read" ON public.subscriptions FOR SELECT TO authenticated USING (auth.uid() = user_id);

CREATE OR REPLACE FUNCTION public.consume_quota(
  _subject TEXT,
  _per_minute INT DEFAULT 20,
  _free_limit INT DEFAULT 20,
  _lock_seconds INT DEFAULT 7200
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r public.usage_counters;
  now_ts TIMESTAMPTZ := now();
BEGIN
  INSERT INTO public.usage_counters(subject) VALUES (_subject)
  ON CONFLICT (subject) DO NOTHING;

  SELECT * INTO r FROM public.usage_counters WHERE subject = _subject FOR UPDATE;

  IF r.locked_until IS NOT NULL AND r.locked_until > now_ts THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'locked',
      'locked_until', r.locked_until, 'used', r.window_count, 'limit', _free_limit);
  END IF;

  IF r.locked_until IS NOT NULL AND r.locked_until <= now_ts THEN
    r.window_count := 0;
    r.locked_until := NULL;
  END IF;

  IF r.minute_start IS NULL OR r.minute_start < now_ts - INTERVAL '1 minute' THEN
    r.minute_start := now_ts;
    r.minute_count := 0;
  END IF;

  IF r.minute_count >= _per_minute THEN
    UPDATE public.usage_counters
      SET minute_start = r.minute_start, minute_count = r.minute_count,
          window_count = r.window_count, locked_until = r.locked_until, updated_at = now_ts
      WHERE subject = _subject;
    RETURN jsonb_build_object('allowed', false, 'reason', 'rate',
      'retry_after', GREATEST(1, 60 - EXTRACT(EPOCH FROM (now_ts - r.minute_start))::INT),
      'used', r.window_count, 'limit', _free_limit);
  END IF;

  IF r.window_count >= _free_limit THEN
    r.locked_until := now_ts + make_interval(secs => _lock_seconds);
    UPDATE public.usage_counters
      SET locked_until = r.locked_until, minute_start = r.minute_start,
          minute_count = r.minute_count, window_count = r.window_count, updated_at = now_ts
      WHERE subject = _subject;
    RETURN jsonb_build_object('allowed', false, 'reason', 'locked',
      'locked_until', r.locked_until, 'used', r.window_count, 'limit', _free_limit);
  END IF;

  UPDATE public.usage_counters
    SET minute_start = r.minute_start,
        minute_count = r.minute_count + 1,
        window_count = r.window_count + 1,
        locked_until = r.locked_until,
        updated_at = now_ts
    WHERE subject = _subject;

  RETURN jsonb_build_object('allowed', true, 'used', r.window_count + 1, 'limit', _free_limit);
END;
$$;

CREATE OR REPLACE FUNCTION public.peek_quota(_subject TEXT, _free_limit INT DEFAULT 20)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r public.usage_counters;
  now_ts TIMESTAMPTZ := now();
BEGIN
  SELECT * INTO r FROM public.usage_counters WHERE subject = _subject;
  IF r IS NULL THEN
    RETURN jsonb_build_object('used', 0, 'limit', _free_limit, 'locked_until', NULL);
  END IF;
  IF r.locked_until IS NOT NULL AND r.locked_until <= now_ts THEN
    RETURN jsonb_build_object('used', 0, 'limit', _free_limit, 'locked_until', NULL);
  END IF;
  RETURN jsonb_build_object('used', r.window_count, 'limit', _free_limit, 'locked_until', r.locked_until);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.consume_quota(TEXT, INT, INT, INT) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.peek_quota(TEXT, INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_quota(TEXT, INT, INT, INT) TO service_role;
GRANT EXECUTE ON FUNCTION public.peek_quota(TEXT, INT) TO service_role;