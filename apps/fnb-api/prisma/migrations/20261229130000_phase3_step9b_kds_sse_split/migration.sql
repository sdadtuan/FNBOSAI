CREATE TYPE "PosServiceMode" AS ENUM ('PREPAID', 'POSTPAID');

ALTER TABLE "branch_settings" ADD COLUMN "pos_service_mode" "PosServiceMode" NOT NULL DEFAULT 'PREPAID';

ALTER TABLE "orders" ADD COLUMN "split_group_id" TEXT,
ADD COLUMN "split_share_amount" DECIMAL(18,0),
ADD COLUMN "is_split_host" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX "orders_tenant_id_split_group_id_idx" ON "orders"("tenant_id", "split_group_id");

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fnbosai_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE branch_settings TO fnbosai_app;
  END IF;
END $$;