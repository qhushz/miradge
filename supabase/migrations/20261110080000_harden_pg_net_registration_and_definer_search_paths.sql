-- pg_net is owned by supabase_admin and its grants cannot be revoked by postgres.
-- Register the non-relocatable extension in the non-exposed extensions schema instead.
-- Guard against losing any unsent HTTP requests: DROP EXTENSION clears the queue.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM net.http_request_queue) THEN
    RAISE EXCEPTION 'Refusing to relocate pg_net while HTTP requests are queued';
  END IF;
END
$$;

-- pg_net keeps response records for a short retention window; recreating it
-- clears those transient records. The queue is checked above before proceeding.
DROP EXTENSION pg_net;
CREATE EXTENSION pg_net WITH SCHEMA extensions;

-- Pin SECURITY DEFINER function search paths. pg_catalog is explicitly first,
-- preventing application objects from shadowing built-in functions.
ALTER FUNCTION public.consume_auth_attempt_quota(text, integer, integer, integer)
  SET search_path TO pg_catalog, public;
ALTER FUNCTION public.consume_quota(text, integer, integer, integer)
  SET search_path TO pg_catalog, public;
ALTER FUNCTION public.miradge_consume_credit(text, uuid, text, integer)
  SET search_path TO pg_catalog, public;
ALTER FUNCTION public.miradge_credit_limit(text, text)
  SET search_path TO pg_catalog, public;
ALTER FUNCTION public.miradge_credit_plan(uuid)
  SET search_path TO pg_catalog, public;
ALTER FUNCTION public.miradge_peek_credits(text, uuid)
  SET search_path TO pg_catalog, public;
ALTER FUNCTION public.miradge_refund_credit(text, uuid, text, integer)
  SET search_path TO pg_catalog, public;
ALTER FUNCTION public.peek_quota(text, integer)
  SET search_path TO pg_catalog, public;
