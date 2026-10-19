-- MIRADGE core foundation:
-- 1) durable autonomous task queue + step/event audit trail
-- 2) immutable snapshots for the existing artifacts table
-- Uses the existing Supabase/PostgreSQL schema; no Prisma/Next.js migration.


-- ---------------------------------------------------------------------------
-- Artifact metadata and stable identity
-- Keep public.artifacts as the current snapshot so existing APIs and UI remain
-- compatible. Each create/edit also records an immutable row in artifact_versions.
-- ---------------------------------------------------------------------------
ALTER TABLE public.artifacts
  ADD COLUMN IF NOT EXISTS artifact_key TEXT,
  ADD COLUMN IF NOT EXISTS file_path TEXT,
  ADD COLUMN IF NOT EXISTS mime_type TEXT NOT NULL DEFAULT 'text/markdown',
  ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS current_version INTEGER NOT NULL DEFAULT 1;

UPDATE public.artifacts
SET current_version = 1
WHERE current_version IS NULL;

ALTER TABLE public.artifacts
  ALTER COLUMN current_version SET DEFAULT 1,
  ALTER COLUMN current_version SET NOT NULL;

UPDATE public.artifacts
SET mime_type = CASE kind
  WHEN 'code' THEN 'text/plain'
  WHEN 'data' THEN 'application/json'
  ELSE 'text/markdown'
END
WHERE mime_type = 'text/markdown';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.artifacts'::regclass
      AND conname = 'artifacts_current_version_positive'
  ) THEN
    ALTER TABLE public.artifacts
      ADD CONSTRAINT artifacts_current_version_positive
      CHECK (current_version >= 1);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.artifacts'::regclass
      AND conname = 'artifacts_metadata_is_object'
  ) THEN
    ALTER TABLE public.artifacts
      ADD CONSTRAINT artifacts_metadata_is_object
      CHECK (jsonb_typeof(metadata) = 'object');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.artifacts'::regclass
      AND conname = 'artifacts_file_path_nonempty'
  ) THEN
    ALTER TABLE public.artifacts
      ADD CONSTRAINT artifacts_file_path_nonempty
      CHECK (file_path IS NULL OR char_length(btrim(file_path)) BETWEEN 1 AND 512);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.artifacts'::regclass
      AND conname = 'artifacts_key_nonempty'
  ) THEN
    ALTER TABLE public.artifacts
      ADD CONSTRAINT artifacts_key_nonempty
      CHECK (artifact_key IS NULL OR char_length(btrim(artifact_key)) BETWEEN 1 AND 160);
  END IF;
END
$$;

CREATE UNIQUE INDEX IF NOT EXISTS artifacts_user_project_key_unique_idx
  ON public.artifacts (
    user_id,
    (COALESCE(project_id, '00000000-0000-0000-0000-000000000000'::uuid)),
    artifact_key
  )
  WHERE artifact_key IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS artifacts_user_project_path_unique_idx
  ON public.artifacts (
    user_id,
    (COALESCE(project_id, '00000000-0000-0000-0000-000000000000'::uuid)),
    file_path
  )
  WHERE file_path IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.artifact_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  artifact_id UUID NOT NULL
    REFERENCES public.artifacts(id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL CHECK (version_number > 0),

  title TEXT NOT NULL,
  kind TEXT NOT NULL
    CHECK (kind IN ('document', 'report', 'note', 'data', 'code')),
  artifact_key TEXT,
  file_path TEXT,
  mime_type TEXT NOT NULL,
  content TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(metadata) = 'object'),
  content_sha256 TEXT NOT NULL
    CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),

  change_summary TEXT NOT NULL DEFAULT 'Artifact saved'
    CHECK (char_length(change_summary) <= 500),
  source TEXT NOT NULL DEFAULT 'application'
    CHECK (source IN (
      'application', 'assistant', 'user',
      'scheduled_task', 'system', 'migration', 'restore'
    )),
  author_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT artifact_versions_number_unique
    UNIQUE (artifact_id, version_number)
);

CREATE INDEX IF NOT EXISTS artifact_versions_history_idx
  ON public.artifact_versions (artifact_id, version_number DESC);

-- Seed each existing artifact before the capture triggers are installed.
-- This gives existing documents a version-1 baseline without changing their IDs
-- or current contents. pgcrypto is already installed in the extensions schema.
INSERT INTO public.artifact_versions (
  artifact_id, version_number, title, kind, artifact_key, file_path,
  mime_type, content, metadata, content_sha256, change_summary, source,
  author_user_id, created_at
)
SELECT
  a.id, a.current_version, a.title, a.kind, a.artifact_key, a.file_path,
  a.mime_type, a.content, a.metadata,
  encode(extensions.digest(convert_to(a.content, 'UTF8'), 'sha256'), 'hex'),
  'Baseline snapshot before version history was enabled',
  'migration', NULL, a.created_at
FROM public.artifacts AS a
ON CONFLICT (artifact_id, version_number) DO NOTHING;

CREATE OR REPLACE FUNCTION public.set_artifact_version_number()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.current_version := 1;
  ELSIF (
    NEW.title IS DISTINCT FROM OLD.title
    OR NEW.kind IS DISTINCT FROM OLD.kind
    OR NEW.artifact_key IS DISTINCT FROM OLD.artifact_key
    OR NEW.file_path IS DISTINCT FROM OLD.file_path
    OR NEW.mime_type IS DISTINCT FROM OLD.mime_type
    OR NEW.content IS DISTINCT FROM OLD.content
    OR NEW.metadata IS DISTINCT FROM OLD.metadata
  ) THEN
    NEW.current_version := OLD.current_version + 1;
    NEW.updated_at := now();
  ELSE
    -- Callers cannot bump or rewind a version without changing artifact data.
    NEW.current_version := OLD.current_version;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.capture_artifact_version()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions, auth
AS $$
DECLARE
  v_source TEXT;
  v_summary TEXT;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.current_version = OLD.current_version THEN
      RETURN NEW;
    END IF;
  END IF;

  v_source := COALESCE(
    NULLIF(current_setting('miradge.artifact_source', true), ''),
    'application'
  );
  IF v_source NOT IN (
    'application', 'assistant', 'user',
    'scheduled_task', 'system', 'migration', 'restore'
  ) THEN
    v_source := 'application';
  END IF;

  v_summary := LEFT(COALESCE(
    NULLIF(current_setting('miradge.artifact_change_summary', true), ''),
    CASE WHEN TG_OP = 'INSERT'
      THEN 'Artifact created'
      ELSE 'Artifact updated'
    END
  ), 500);

  INSERT INTO public.artifact_versions (
    artifact_id, version_number, title, kind, artifact_key, file_path,
    mime_type, content, metadata, content_sha256, change_summary,
    source, author_user_id
  )
  VALUES (
    NEW.id, NEW.current_version, NEW.title, NEW.kind, NEW.artifact_key,
    NEW.file_path, NEW.mime_type, NEW.content, NEW.metadata,
    encode(extensions.digest(convert_to(NEW.content, 'UTF8'), 'sha256'), 'hex'),
    v_summary, v_source, auth.uid()
  )
  ON CONFLICT (artifact_id, version_number) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS artifacts_version_number_before_write ON public.artifacts;
CREATE TRIGGER artifacts_version_number_before_write
BEFORE INSERT OR UPDATE OF
  title, kind, artifact_key, file_path,
  mime_type, content, metadata, current_version
ON public.artifacts
FOR EACH ROW
EXECUTE FUNCTION public.set_artifact_version_number();

DROP TRIGGER IF EXISTS artifacts_capture_version_after_write ON public.artifacts;
CREATE TRIGGER artifacts_capture_version_after_write
AFTER INSERT OR UPDATE OF
  title, kind, artifact_key, file_path,
  mime_type, content, metadata, current_version
ON public.artifacts
FOR EACH ROW
EXECUTE FUNCTION public.capture_artifact_version();

ALTER TABLE public.artifact_versions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.artifact_versions FROM anon, authenticated;
GRANT SELECT ON TABLE public.artifact_versions TO authenticated;
GRANT ALL ON TABLE public.artifact_versions TO service_role;

DROP POLICY IF EXISTS artifact_versions_read_own ON public.artifact_versions;
CREATE POLICY artifact_versions_read_own
  ON public.artifact_versions
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.artifacts AS a
      WHERE a.id = artifact_id
        AND a.user_id = (SELECT auth.uid())
    )
  );

REVOKE ALL ON FUNCTION public.set_artifact_version_number()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.capture_artifact_version()
  FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Durable autonomous task queue
-- This is a data contract for the worker: claim due tasks atomically, use leases,
-- persist step/event state, retry transient errors, and enforce approval gates.
-- Credentials/secrets must never be put in payload or step JSON.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.autonomous_tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  project_id UUID REFERENCES public.projects(id) ON DELETE SET NULL,
  scheduled_agent_id UUID
    REFERENCES public.scheduled_agents(id) ON DELETE SET NULL,

  title TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
  task_type TEXT NOT NULL CHECK (char_length(btrim(task_type)) BETWEEN 1 AND 80),
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN (
      'queued', 'awaiting_approval', 'executing', 'retrying',
      'completed', 'failed', 'cancelled'
    )),

  trigger_time TIMESTAMPTZ NOT NULL,
  run_after TIMESTAMPTZ NOT NULL,

  payload JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(payload) = 'object'),
  payload_version SMALLINT NOT NULL DEFAULT 1 CHECK (payload_version > 0),
  result JSONB,

  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  max_retries SMALLINT NOT NULL DEFAULT 3 CHECK (max_retries BETWEEN 0 AND 10),
  idempotency_key TEXT,

  requires_approval BOOLEAN NOT NULL DEFAULT false,
  approved_at TIMESTAMPTZ,
  approved_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,

  worker_id TEXT,
  lease_token UUID,
  lease_expires_at TIMESTAMPTZ,

  last_error TEXT CHECK (last_error IS NULL OR char_length(last_error) <= 2000),
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT autonomous_tasks_id_user_unique UNIQUE (id, user_id),
  CONSTRAINT autonomous_tasks_approval_guard CHECK (
    NOT requires_approval
    OR approved_at IS NOT NULL
    OR status IN ('awaiting_approval', 'cancelled', 'failed')
  ),
  CONSTRAINT autonomous_tasks_approval_actor_guard CHECK (
    approved_at IS NULL OR approved_by IS NOT NULL
  ),
  CONSTRAINT autonomous_tasks_lease_guard CHECK (
    status <> 'executing'
    OR (worker_id IS NOT NULL AND lease_token IS NOT NULL AND lease_expires_at IS NOT NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS autonomous_tasks_idempotency_idx
  ON public.autonomous_tasks (user_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS autonomous_tasks_due_idx
  ON public.autonomous_tasks (run_after, created_at)
  WHERE status IN ('queued', 'retrying');

CREATE INDEX IF NOT EXISTS autonomous_tasks_user_status_idx
  ON public.autonomous_tasks (user_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS autonomous_tasks_expired_lease_idx
  ON public.autonomous_tasks (lease_expires_at)
  WHERE status = 'executing';

CREATE TABLE IF NOT EXISTS public.autonomous_task_steps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id UUID NOT NULL,
  user_id UUID NOT NULL,
  attempt_number INTEGER NOT NULL CHECK (attempt_number > 0),
  step_index INTEGER NOT NULL CHECK (step_index >= 0),
  action_type TEXT NOT NULL CHECK (char_length(btrim(action_type)) BETWEEN 1 AND 120),
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN (
      'queued', 'awaiting_approval', 'executing', 'retrying',
      'completed', 'failed', 'skipped'
    )),
  input JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(input) = 'object'),
  output JSONB,
  error_message TEXT,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT autonomous_task_steps_parent_fk
    FOREIGN KEY (task_id, user_id)
    REFERENCES public.autonomous_tasks(id, user_id)
    ON DELETE CASCADE,
  CONSTRAINT autonomous_task_steps_attempt_index_unique
    UNIQUE (task_id, attempt_number, step_index)
);

CREATE INDEX IF NOT EXISTS autonomous_task_steps_task_idx
  ON public.autonomous_task_steps (task_id, attempt_number, step_index);

CREATE TABLE IF NOT EXISTS public.autonomous_task_events (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  task_id UUID NOT NULL,
  user_id UUID NOT NULL,
  event_type TEXT NOT NULL
    CHECK (event_type IN (
      'queued', 'plan_created', 'progress', 'step_started',
      'step_completed', 'approval_requested', 'approved',
      'retrying', 'completed', 'failed', 'cancelled'
    )),
  message TEXT NOT NULL CHECK (char_length(message) BETWEEN 1 AND 2000),
  data JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(data) = 'object'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT autonomous_task_events_parent_fk
    FOREIGN KEY (task_id, user_id)
    REFERENCES public.autonomous_tasks(id, user_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS autonomous_task_events_task_idx
  ON public.autonomous_task_events (task_id, id);

CREATE INDEX IF NOT EXISTS autonomous_task_events_user_idx
  ON public.autonomous_task_events (user_id, created_at DESC);

ALTER TABLE public.autonomous_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.autonomous_task_steps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.autonomous_task_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.autonomous_tasks FROM anon, authenticated;
REVOKE ALL ON TABLE public.autonomous_task_steps FROM anon, authenticated;
REVOKE ALL ON TABLE public.autonomous_task_events FROM anon, authenticated;

GRANT SELECT ON TABLE public.autonomous_tasks TO authenticated;
GRANT SELECT ON TABLE public.autonomous_task_steps TO authenticated;
GRANT SELECT ON TABLE public.autonomous_task_events TO authenticated;

GRANT ALL ON TABLE public.autonomous_tasks TO service_role;
GRANT ALL ON TABLE public.autonomous_task_steps TO service_role;
GRANT ALL ON TABLE public.autonomous_task_events TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.autonomous_task_events_id_seq TO service_role;

DROP POLICY IF EXISTS autonomous_tasks_read_own ON public.autonomous_tasks;
CREATE POLICY autonomous_tasks_read_own
  ON public.autonomous_tasks FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS autonomous_task_steps_read_own ON public.autonomous_task_steps;
CREATE POLICY autonomous_task_steps_read_own
  ON public.autonomous_task_steps FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS autonomous_task_events_read_own ON public.autonomous_task_events;
CREATE POLICY autonomous_task_events_read_own
  ON public.autonomous_task_events FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime'
  ) AND NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'autonomous_task_events'
  ) THEN
    ALTER PUBLICATION supabase_realtime
      ADD TABLE public.autonomous_task_events;
  END IF;
END
$$;

