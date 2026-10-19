-- Atomic, owner-checked artifact restore. The trigger records restoration as a new immutable version.
CREATE OR REPLACE FUNCTION public.set_artifact_version_number()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.current_version := 1;
  ELSIF NULLIF(current_setting('miradge.artifact_source', true), '') = 'restore' THEN
    NEW.current_version := OLD.current_version + 1;
    NEW.updated_at := now();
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
    NEW.current_version := OLD.current_version;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.restore_artifact_version(
  p_user_id UUID,
  p_artifact_id UUID,
  p_version_number INTEGER,
  p_expected_current_version INTEGER
)
RETURNS public.artifacts
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions, auth
AS $function$
DECLARE
  current_artifact public.artifacts%ROWTYPE;
  source_version public.artifact_versions%ROWTYPE;
  restored_artifact public.artifacts%ROWTYPE;
BEGIN
  IF p_user_id IS NULL OR p_artifact_id IS NULL
     OR p_version_number IS NULL OR p_version_number < 1
     OR p_expected_current_version IS NULL OR p_expected_current_version < 1 THEN
    RAISE EXCEPTION 'Invalid artifact restore request' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO current_artifact
  FROM public.artifacts
  WHERE id = p_artifact_id AND user_id = p_user_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Artifact not found' USING ERRCODE = 'P0002';
  END IF;

  IF current_artifact.current_version <> p_expected_current_version THEN
    RAISE EXCEPTION 'Artifact changed since it was opened. Reload its history and try again.'
      USING ERRCODE = '40001';
  END IF;

  SELECT * INTO source_version
  FROM public.artifact_versions
  WHERE artifact_id = p_artifact_id AND version_number = p_version_number;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Artifact version not found' USING ERRCODE = 'P0002';
  END IF;

  PERFORM set_config('miradge.artifact_source', 'restore', true);
  PERFORM set_config('miradge.artifact_change_summary', 'Restored from version ' || p_version_number::text, true);

  UPDATE public.artifacts SET
    title = source_version.title,
    kind = source_version.kind,
    artifact_key = source_version.artifact_key,
    file_path = source_version.file_path,
    mime_type = source_version.mime_type,
    content = source_version.content,
    metadata = source_version.metadata,
    updated_at = now()
  WHERE id = p_artifact_id AND user_id = p_user_id
  RETURNING * INTO restored_artifact;

  RETURN restored_artifact;
END;
$function$;

REVOKE ALL ON FUNCTION public.restore_artifact_version(UUID, UUID, INTEGER, INTEGER)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.restore_artifact_version(UUID, UUID, INTEGER, INTEGER)
  TO service_role;
