-- Durable claim/complete primitives for the autonomous task worker.
-- All public execution routes call these through service_role only.

CREATE OR REPLACE FUNCTION public.claim_autonomous_tasks(
  p_worker_id TEXT,
  p_lease_seconds INTEGER DEFAULT 300,
  p_batch_size INTEGER DEFAULT 2
)
RETURNS SETOF public.autonomous_tasks
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_worker_id TEXT := LEFT(BTRIM(COALESCE(p_worker_id, '')), 120);
  v_lease_seconds INTEGER := LEAST(GREATEST(COALESCE(p_lease_seconds, 300), 60), 900);
  v_batch_size INTEGER := LEAST(GREATEST(COALESCE(p_batch_size, 2), 1), 5);
BEGIN
  IF v_worker_id = '' THEN
    RAISE EXCEPTION 'Worker id is required' USING ERRCODE = '22023';
  END IF;

  -- A crashed invocation must not strand tasks forever. Expired leases return
  -- to retrying while budget remains; exhausted tasks are terminally failed.
  -- Return terminally failed lease recoveries to the caller so it can send a
  -- user notification. Retrying lease recoveries remain queued for a future poll.
  RETURN QUERY
  WITH expired AS (
    UPDATE public.autonomous_tasks AS t
    SET
      status = CASE WHEN t.attempt_count <= t.max_retries THEN 'retrying' ELSE 'failed' END,
      run_after = CASE
        WHEN t.attempt_count <= t.max_retries
          THEN clock_timestamp() + make_interval(secs => LEAST(600, 15 * power(2::numeric, GREATEST(0, LEAST(t.attempt_count - 1, 5)))::integer))
        ELSE t.run_after
      END,
      last_error = COALESCE(t.last_error, 'The previous worker lease expired before the task completed.'),
      completed_at = CASE WHEN t.attempt_count <= t.max_retries THEN t.completed_at ELSE clock_timestamp() END,
      worker_id = NULL,
      lease_token = NULL,
      lease_expires_at = NULL,
      updated_at = clock_timestamp()
    WHERE t.status = 'executing'
      AND t.lease_expires_at IS NOT NULL
      AND t.lease_expires_at <= clock_timestamp()
    RETURNING t.*
  ),
  events AS (
    INSERT INTO public.autonomous_task_events (
      task_id, user_id, event_type, message, data
    )
    SELECT
      expired.id,
      expired.user_id,
      expired.status,
      CASE
        WHEN expired.status = 'retrying' THEN 'The worker lease expired; the task was queued for retry.'
        ELSE 'The worker lease expired and the retry budget was exhausted.'
      END,
      jsonb_build_object(
        'attemptCount', expired.attempt_count,
        'reason', 'lease_expired',
        'error', expired.last_error
      )
    FROM expired
    RETURNING task_id
  )
  SELECT expired.*
  FROM expired
  JOIN events ON events.task_id = expired.id
  WHERE expired.status = 'failed';

  RETURN QUERY
  WITH due AS MATERIALIZED (
    SELECT t.id
    FROM public.autonomous_tasks AS t
    WHERE t.status IN ('queued', 'retrying')
      AND t.run_after <= clock_timestamp()
      AND (NOT t.requires_approval OR t.approved_at IS NOT NULL)
    ORDER BY t.run_after ASC, t.created_at ASC
    FOR UPDATE SKIP LOCKED
    LIMIT v_batch_size
  )
  UPDATE public.autonomous_tasks AS t
  SET
    status = 'executing',
    attempt_count = t.attempt_count + 1,
    worker_id = v_worker_id,
    lease_token = gen_random_uuid(),
    lease_expires_at = clock_timestamp() + make_interval(secs => v_lease_seconds),
    started_at = COALESCE(t.started_at, clock_timestamp()),
    updated_at = clock_timestamp()
  FROM due
  WHERE t.id = due.id
    AND t.status IN ('queued', 'retrying')
  RETURNING t.*;
END;
$function$;


CREATE OR REPLACE FUNCTION public.complete_autonomous_task(
  p_user_id UUID,
  p_task_id UUID,
  p_lease_token UUID,
  p_artifact_title TEXT,
  p_artifact_kind TEXT,
  p_artifact_content TEXT,
  p_artifact_metadata JSONB,
  p_task_result JSONB
)
RETURNS TABLE(artifact_id UUID, artifact_version INTEGER)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions, auth
AS $function$
DECLARE
  v_task public.autonomous_tasks%ROWTYPE;
  v_artifact_id UUID;
  v_artifact_version INTEGER;
  v_artifact_title TEXT := LEFT(BTRIM(COALESCE(p_artifact_title, '')), 200);
  v_artifact_kind TEXT := COALESCE(p_artifact_kind, 'document');
  v_artifact_content TEXT := COALESCE(p_artifact_content, '');
  v_artifact_metadata JSONB := COALESCE(p_artifact_metadata, '{}'::jsonb);
  v_task_result JSONB := COALESCE(p_task_result, '{}'::jsonb);
BEGIN
  IF p_user_id IS NULL OR p_task_id IS NULL OR p_lease_token IS NULL THEN
    RAISE EXCEPTION 'Task id, user id and lease token are required'
      USING ERRCODE = '22023';
  END IF;
  IF v_artifact_title = '' OR v_artifact_content = '' THEN
    RAISE EXCEPTION 'Artifact title and content are required'
      USING ERRCODE = '22023';
  END IF;
  IF char_length(v_artifact_content) > 1200000 THEN
    RAISE EXCEPTION 'Scheduled output exceeds the artifact size limit'
      USING ERRCODE = '22001';
  END IF;
  IF v_artifact_kind NOT IN ('document', 'report', 'note', 'data', 'code') THEN
    RAISE EXCEPTION 'Invalid artifact kind'
      USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(v_artifact_metadata) IS DISTINCT FROM 'object'
     OR jsonb_typeof(v_task_result) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Artifact metadata and task result must be JSON objects'
      USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_task
  FROM public.autonomous_tasks AS t
  WHERE t.id = p_task_id
    AND t.user_id = p_user_id
    AND t.status = 'executing'
    AND t.lease_token = p_lease_token
    AND t.lease_expires_at > clock_timestamp()
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Task lease was lost or expired; output was not committed'
      USING ERRCODE = '40001';
  END IF;

  INSERT INTO public.artifacts (
    user_id, project_id, title, kind, content,
    artifact_key, file_path, mime_type, metadata
  )
  VALUES (
    v_task.user_id,
    v_task.project_id,
    v_artifact_title,
    v_artifact_kind,
    v_artifact_content,
    NULL,
    NULL,
    CASE WHEN v_artifact_kind = 'code' THEN 'text/plain'
         WHEN v_artifact_kind = 'data' THEN 'application/json'
         ELSE 'text/markdown' END,
    v_artifact_metadata || jsonb_build_object(
      'autonomousTaskId', v_task.id,
      'autonomousTaskType', v_task.task_type,
      'attemptNumber', v_task.attempt_count
    )
  )
  RETURNING id, current_version INTO v_artifact_id, v_artifact_version;

  UPDATE public.autonomous_tasks
  SET
    status = 'completed',
    result = v_task_result || jsonb_build_object(
      'artifactId', v_artifact_id,
      'artifactVersion', v_artifact_version,
      'artifactTitle', v_artifact_title
    ),
    last_error = NULL,
    completed_at = clock_timestamp(),
    worker_id = NULL,
    lease_token = NULL,
    lease_expires_at = NULL,
    updated_at = clock_timestamp()
  WHERE id = v_task.id AND user_id = v_task.user_id;

  UPDATE public.autonomous_task_steps
  SET
    status = 'completed',
    output = jsonb_build_object(
      'artifactId', v_artifact_id,
      'artifactVersion', v_artifact_version,
      'artifactTitle', v_artifact_title
    ),
    completed_at = clock_timestamp(),
    updated_at = clock_timestamp()
  WHERE task_id = v_task.id
    AND user_id = v_task.user_id
    AND attempt_number = v_task.attempt_count
    AND step_index = 0
    AND status = 'executing';

  INSERT INTO public.autonomous_task_events (
    task_id, user_id, event_type, message, data
  )
  VALUES (
    v_task.id,
    v_task.user_id,
    'completed',
    'Task completed and its output was saved as an Artifact.',
    jsonb_build_object(
      'artifactId', v_artifact_id,
      'artifactVersion', v_artifact_version,
      'attemptCount', v_task.attempt_count
    )
  );

  RETURN QUERY SELECT v_artifact_id, v_artifact_version;
END;
$function$;

REVOKE ALL ON FUNCTION public.claim_autonomous_tasks(TEXT, INTEGER, INTEGER)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_autonomous_task(UUID, UUID, UUID, TEXT, TEXT, TEXT, JSONB, JSONB)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.claim_autonomous_tasks(TEXT, INTEGER, INTEGER)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_autonomous_task(UUID, UUID, UUID, TEXT, TEXT, TEXT, JSONB, JSONB)
  TO service_role;
