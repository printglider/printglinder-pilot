-- Row Level Security: tenant isolation enforced by Postgres, not only by application code.
-- See docs/decisiones/db.md (D-027).
--
-- How it works:
--   * The API runs every tenant-scoped request inside a transaction that first runs
--       SELECT set_config('app.tenant_id', '<uuid>', true);   -- true = local to the transaction
--   * Policies compare tenant_id with that setting. If it is not set, NULLIF(...) yields NULL,
--     the comparison is never true, and the query sees zero rows (fail closed).
--   * FORCE makes the table owner obey the policies too, so a misconfigured connection as owner
--     does not silently bypass isolation. Cross-tenant work (webhooks, agent auth, workers,
--     platform admin) uses a dedicated role with BYPASSRLS, created by infrastructure, not here.

CREATE FUNCTION current_tenant_id() RETURNS uuid
  LANGUAGE sql STABLE
  AS $$ SELECT NULLIF(current_setting('app.tenant_id', true), '')::uuid $$;

-- tenants: a tenant can see only its own row
ALTER TABLE "tenants" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tenants" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "tenants"
  USING ("id" = current_tenant_id())
  WITH CHECK ("id" = current_tenant_id());

-- every table with a tenant_id column
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'memberships', 'locations', 'edge_agents', 'printers', 'printer_prices',
    'orders', 'documents', 'payments', 'print_jobs', 'order_events'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (tenant_id = current_tenant_id()) WITH CHECK (tenant_id = current_tenant_id())',
      t
    );
  END LOOP;
END $$;

-- order_events is append-only: history must not be rewritten.
-- Statement-level so any UPDATE/DELETE/TRUNCATE statement fails, even one matching zero rows.
CREATE FUNCTION forbid_order_event_changes() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'order_events is append-only';
END $$;

CREATE TRIGGER order_events_append_only
  BEFORE UPDATE OR DELETE OR TRUNCATE ON "order_events"
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_order_event_changes();
