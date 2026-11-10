-- RLS does not protect TRUNCATE, and browser roles do not need schema-maintenance,
-- trigger-creation, or foreign-key creation privileges on application tables.
-- Keep existing SELECT/INSERT/UPDATE/DELETE grants; ownership remains enforced by RLS.
REVOKE TRUNCATE, REFERENCES, TRIGGER, MAINTAIN
  ON ALL TABLES IN SCHEMA public
  FROM authenticated;

-- Apply the same restriction to future tables created by the migration owner.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON TABLES
  FROM authenticated;
