-- Reduce default privileges for objects created by the postgres migration role.
-- Existing grants are unaffected; future access must be explicitly granted by a migration.
-- Tables remain available to authenticated users via explicit grants and RLS ownership policies.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL PRIVILEGES ON TABLES FROM anon;

-- Functions must not become browser-callable RPCs just because they were created.
-- PUBLIC execute is a cluster-wide default, so remove it globally for this owner.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- Supabase's project defaults also explicitly grant execute to these browser roles.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE EXECUTE ON FUNCTIONS FROM anon, authenticated;
