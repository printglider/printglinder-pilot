-- Runs once, when the local volume is created. Mirrors the roles production will have (D-047).
-- Passwords are for local development only.

-- Owns the schema and runs migrations. Subject to RLS because tables use FORCE ROW LEVEL SECURITY.
CREATE ROLE selfprint_owner LOGIN PASSWORD 'selfprint_owner';
-- The API for tenant requests. No BYPASSRLS: sees only the tenant set in app.tenant_id.
CREATE ROLE selfprint_app LOGIN PASSWORD 'selfprint_app';
-- Cross-tenant work: Square webhooks, agent authentication, workers, platform admin, seeds.
CREATE ROLE selfprint_system LOGIN PASSWORD 'selfprint_system' BYPASSRLS;

ALTER DATABASE selfprint OWNER TO selfprint_owner;
ALTER SCHEMA public OWNER TO selfprint_owner;
GRANT USAGE ON SCHEMA public TO selfprint_app, selfprint_system;

-- Tables created later by migrations (as selfprint_owner) are automatically usable by the other roles.
ALTER DEFAULT PRIVILEGES FOR ROLE selfprint_owner IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO selfprint_app, selfprint_system;
ALTER DEFAULT PRIVILEGES FOR ROLE selfprint_owner IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO selfprint_app, selfprint_system;
