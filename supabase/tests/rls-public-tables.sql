-- Run in Supabase SQL Editor or CI against a migrated test database.
-- Fail if any ordinary public table has RLS disabled or has no policy at all.
DO $$
DECLARE
  unsafe_table record;
BEGIN
  SELECT c.relname INTO unsafe_table
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relkind IN ('r', 'p')
    AND c.relname NOT LIKE '\_%' ESCAPE '\'
    AND (NOT c.relrowsecurity OR NOT EXISTS (
      SELECT 1 FROM pg_policies p
      WHERE p.schemaname = 'public' AND p.tablename = c.relname
    ))
  LIMIT 1;

  IF FOUND THEN
    RAISE EXCEPTION 'Public table % has RLS disabled or no RLS policy', unsafe_table.relname;
  END IF;
END $$;

-- Cross-user ownership policy smoke check:
-- Run this in the test harness with two authenticated users and attempt to
-- SELECT/UPDATE/DELETE rows owned by the other user. Those requests must return
-- no rows or permission errors. This SQL catalog assertion ensures policies
-- exist; it does not replace the two-user integration test.
SELECT schemaname, tablename, policyname, cmd, qual, with_check
FROM pg_policies
WHERE schemaname = 'public'
ORDER BY tablename, policyname;
