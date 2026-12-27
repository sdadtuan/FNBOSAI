-- Phase 1 pilot review hardening. Do not edit previous migrations.

ALTER TABLE "employees" ADD COLUMN "password_failed_attempts" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "employees" ADD COLUMN "password_locked_until" TIMESTAMP(3);
ALTER TABLE "employees" ADD COLUMN "token_version" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "auth_rate_limits" (
  "id" TEXT NOT NULL,
  "scope" TEXT NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "window_start" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "locked_until" TIMESTAMP(3),
  CONSTRAINT "auth_rate_limits_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "auth_rate_limits_scope_key" ON "auth_rate_limits"("scope");

ALTER TYPE "OrderStatus" ADD VALUE 'CANCELLED';

ALTER TABLE "orders" ADD COLUMN "discount_percent" INTEGER;
ALTER TABLE "orders" ADD COLUMN "refunded_total" DECIMAL(18,0) NOT NULL DEFAULT 0;

CREATE TYPE "OptionGroupKind" AS ENUM ('OPTION', 'TOPPING');
ALTER TABLE "option_groups" ADD COLUMN "kind" "OptionGroupKind" NOT NULL DEFAULT 'OPTION';
UPDATE "option_groups" SET "kind" = 'TOPPING' WHERE "name" = 'Topping';

ALTER TABLE "idempotency_keys" ADD COLUMN "endpoint" TEXT NOT NULL DEFAULT '';
ALTER TABLE "idempotency_keys" ADD COLUMN "order_id" TEXT;

CREATE UNIQUE INDEX "order_voids_refunds_order_id_key" ON "order_voids_refunds"("order_id");
DROP INDEX IF EXISTS "idempotency_keys_tenant_id_key_key";
CREATE UNIQUE INDEX "idempotency_keys_tenant_id_endpoint_key_key" ON "idempotency_keys"("tenant_id", "endpoint", "key");
CREATE UNIQUE INDEX "shifts_one_open_per_branch" ON "shifts"("tenant_id", "branch_id") WHERE "status" = 'OPEN';

DO $$
BEGIN
  IF current_database() <> 'fnbosai_dev' THEN
    RETURN;
  END IF;
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE auth_rate_limits TO fnbosai_app;
END $$;
