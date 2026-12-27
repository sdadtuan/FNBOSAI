-- Report indexes: tenant + branch + time
CREATE INDEX "orders_tenant_id_branch_id_paid_at_idx" ON "orders"("tenant_id", "branch_id", "paid_at");
CREATE INDEX "orders_tenant_id_status_paid_at_idx" ON "orders"("tenant_id", "status", "paid_at");
CREATE INDEX "payments_tenant_id_branch_id_paid_at_idx" ON "payments"("tenant_id", "branch_id", "paid_at");
CREATE INDEX "payments_tenant_id_shift_id_method_idx" ON "payments"("tenant_id", "shift_id", "method");
CREATE INDEX "shifts_tenant_id_branch_id_opened_at_idx" ON "shifts"("tenant_id", "branch_id", "opened_at");
CREATE INDEX "audit_logs_tenant_id_branch_id_created_at_idx" ON "audit_logs"("tenant_id", "branch_id", "created_at");
CREATE INDEX "audit_logs_tenant_id_actor_id_created_at_idx" ON "audit_logs"("tenant_id", "actor_id", "created_at");
CREATE INDEX "audit_logs_tenant_id_action_created_at_idx" ON "audit_logs"("tenant_id", "action", "created_at");
CREATE INDEX "stock_ledger_tenant_id_warehouse_id_created_at_idx" ON "stock_ledger"("tenant_id", "warehouse_id", "created_at");

-- Local-only application role for fnbosai_dev. Migration still runs as owner/superuser `fnbosai`.
DO $$
BEGIN
  IF current_database() <> 'fnbosai_dev' THEN
    RAISE NOTICE 'Skip app role setup outside fnbosai_dev';
    RETURN;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fnbosai_app') THEN
    CREATE ROLE fnbosai_app LOGIN PASSWORD 'fnbosai_app_dev' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;

  GRANT CONNECT ON DATABASE fnbosai_dev TO fnbosai_app;
  GRANT USAGE ON SCHEMA public TO fnbosai_app;
  GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO fnbosai_app;
  GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO fnbosai_app;
  ALTER DEFAULT PRIVILEGES FOR ROLE fnbosai IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO fnbosai_app;
  ALTER DEFAULT PRIVILEGES FOR ROLE fnbosai IN SCHEMA public
    GRANT USAGE, SELECT ON SEQUENCES TO fnbosai_app;

  REVOKE UPDATE, DELETE, TRUNCATE ON TABLE audit_logs FROM fnbosai_app;
  GRANT SELECT, INSERT ON TABLE audit_logs TO fnbosai_app;
END $$;
