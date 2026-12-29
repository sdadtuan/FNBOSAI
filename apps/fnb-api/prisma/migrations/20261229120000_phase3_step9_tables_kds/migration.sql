-- Step 9 — Tables + KDS (additive)

CREATE TYPE "TableStatus" AS ENUM ('EMPTY', 'SERVING', 'AWAITING_PAYMENT', 'RESERVED', 'CLEANING');
CREATE TYPE "KitchenLineStatus" AS ENUM ('NEW', 'HELD', 'SENT', 'IN_PROGRESS', 'DONE', 'SERVED', 'VOIDED');
CREATE TYPE "KitchenTicketStatus" AS ENUM ('OPEN', 'IN_PROGRESS', 'DONE', 'CANCELLED');
CREATE TYPE "TipPool" AS ENUM ('PERSONAL', 'SHARED');

ALTER TYPE "PrintJobType" ADD VALUE IF NOT EXISTS 'KITCHEN';

ALTER TABLE "menu_items" ADD COLUMN IF NOT EXISTS "sla_minutes" INTEGER;

ALTER TABLE "orders" ADD COLUMN "table_id" TEXT,
ADD COLUMN "parent_order_id" TEXT,
ADD COLUMN "merged_into_order_id" TEXT,
ADD COLUMN "awaiting_payment" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "order_lines" ADD COLUMN "kitchen_line_status" "KitchenLineStatus" NOT NULL DEFAULT 'NEW',
ADD COLUMN "station_id" TEXT,
ADD COLUMN "sla_minutes" INTEGER,
ADD COLUMN "remake_of_line_id" TEXT,
ADD COLUMN "is_complimentary" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "kitchen_batch_id" TEXT,
ADD COLUMN "kitchen_sent_at" TIMESTAMP(3),
ADD COLUMN "kitchen_done_at" TIMESTAMP(3),
ADD COLUMN "kitchen_served_at" TIMESTAMP(3);

CREATE TABLE "areas" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "branch_id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "surcharge_json" JSONB,
    "service_fee_json" JSONB,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "areas_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "kitchen_stations" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "branch_id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "kitchen_stations_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "tables" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "branch_id" TEXT NOT NULL,
    "area_id" TEXT,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "seats" INTEGER NOT NULL DEFAULT 4,
    "shape" TEXT NOT NULL DEFAULT 'RECT',
    "pos_x" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "pos_y" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "qr_token" TEXT NOT NULL,
    "status" "TableStatus" NOT NULL DEFAULT 'EMPTY',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tables_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "table_sessions" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "branch_id" TEXT NOT NULL,
    "table_id" TEXT NOT NULL,
    "order_id" TEXT,
    "guest_count" INTEGER,
    "opened_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_at" TIMESTAMP(3),

    CONSTRAINT "table_sessions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "kitchen_tickets" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "branch_id" TEXT NOT NULL,
    "station_id" TEXT NOT NULL,
    "order_id" TEXT NOT NULL,
    "batch_id" TEXT NOT NULL,
    "status" "KitchenTicketStatus" NOT NULL DEFAULT 'OPEN',
    "ticket_no" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "accepted_at" TIMESTAMP(3),
    "done_at" TIMESTAMP(3),

    CONSTRAINT "kitchen_tickets_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "kitchen_ticket_lines" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "ticket_id" TEXT NOT NULL,
    "order_line_id" TEXT NOT NULL,
    "qty" INTEGER NOT NULL,
    "status" "KitchenLineStatus" NOT NULL DEFAULT 'SENT',
    "accepted_at" TIMESTAMP(3),
    "done_at" TIMESTAMP(3),
    "served_at" TIMESTAMP(3),

    CONSTRAINT "kitchen_ticket_lines_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "kitchen_send_batches" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "order_id" TEXT NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "ticket_ids_json" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "kitchen_send_batches_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "tips" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "branch_id" TEXT NOT NULL,
    "order_id" TEXT NOT NULL,
    "shift_id" TEXT NOT NULL,
    "amount" DECIMAL(18,0) NOT NULL,
    "pool" "TipPool" NOT NULL DEFAULT 'PERSONAL',
    "employee_id" TEXT,
    "note" TEXT,
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tips_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "areas_tenant_id_branch_id_code_key" ON "areas"("tenant_id", "branch_id", "code");
CREATE INDEX "areas_tenant_id_idx" ON "areas"("tenant_id");
CREATE INDEX "areas_tenant_id_branch_id_idx" ON "areas"("tenant_id", "branch_id");

CREATE UNIQUE INDEX "kitchen_stations_tenant_id_branch_id_code_key" ON "kitchen_stations"("tenant_id", "branch_id", "code");
CREATE INDEX "kitchen_stations_tenant_id_idx" ON "kitchen_stations"("tenant_id");
CREATE INDEX "kitchen_stations_tenant_id_branch_id_idx" ON "kitchen_stations"("tenant_id", "branch_id");

CREATE UNIQUE INDEX "tables_tenant_id_branch_id_code_key" ON "tables"("tenant_id", "branch_id", "code");
CREATE UNIQUE INDEX "tables_qr_token_key" ON "tables"("qr_token");
CREATE INDEX "tables_tenant_id_idx" ON "tables"("tenant_id");
CREATE INDEX "tables_tenant_id_branch_id_idx" ON "tables"("tenant_id", "branch_id");

CREATE INDEX "table_sessions_tenant_id_idx" ON "table_sessions"("tenant_id");
CREATE INDEX "table_sessions_tenant_id_branch_id_idx" ON "table_sessions"("tenant_id", "branch_id");
CREATE INDEX "table_sessions_tenant_id_table_id_idx" ON "table_sessions"("tenant_id", "table_id");

CREATE INDEX "kitchen_tickets_tenant_id_idx" ON "kitchen_tickets"("tenant_id");
CREATE INDEX "kitchen_tickets_tenant_id_station_id_status_idx" ON "kitchen_tickets"("tenant_id", "station_id", "status");

CREATE INDEX "kitchen_ticket_lines_tenant_id_idx" ON "kitchen_ticket_lines"("tenant_id");
CREATE UNIQUE INDEX "kitchen_ticket_lines_tenant_id_order_line_id_key" ON "kitchen_ticket_lines"("tenant_id", "order_line_id");

CREATE UNIQUE INDEX "kitchen_send_batches_tenant_id_idempotency_key_key" ON "kitchen_send_batches"("tenant_id", "idempotency_key");
CREATE INDEX "kitchen_send_batches_tenant_id_order_id_idx" ON "kitchen_send_batches"("tenant_id", "order_id");

CREATE INDEX "tips_tenant_id_idx" ON "tips"("tenant_id");
CREATE INDEX "tips_tenant_id_branch_id_created_at_idx" ON "tips"("tenant_id", "branch_id", "created_at");

CREATE INDEX "orders_tenant_id_table_id_idx" ON "orders"("tenant_id", "table_id");

CREATE UNIQUE INDEX "orders_one_open_bill_per_table_idx" ON "orders" ("tenant_id", "table_id")
WHERE "table_id" IS NOT NULL AND "status" IN ('OPEN', 'HELD');

ALTER TABLE "menu_items" ADD CONSTRAINT "menu_items_station_id_fkey"
FOREIGN KEY ("station_id") REFERENCES "kitchen_stations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "areas" ADD CONSTRAINT "areas_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "areas" ADD CONSTRAINT "areas_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "kitchen_stations" ADD CONSTRAINT "kitchen_stations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "kitchen_stations" ADD CONSTRAINT "kitchen_stations_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tables" ADD CONSTRAINT "tables_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tables" ADD CONSTRAINT "tables_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tables" ADD CONSTRAINT "tables_area_id_fkey" FOREIGN KEY ("area_id") REFERENCES "areas"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "table_sessions" ADD CONSTRAINT "table_sessions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "table_sessions" ADD CONSTRAINT "table_sessions_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "table_sessions" ADD CONSTRAINT "table_sessions_table_id_fkey" FOREIGN KEY ("table_id") REFERENCES "tables"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "table_sessions" ADD CONSTRAINT "table_sessions_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "orders" ADD CONSTRAINT "orders_table_id_fkey" FOREIGN KEY ("table_id") REFERENCES "tables"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "orders" ADD CONSTRAINT "orders_parent_order_id_fkey" FOREIGN KEY ("parent_order_id") REFERENCES "orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "orders" ADD CONSTRAINT "orders_merged_into_order_id_fkey" FOREIGN KEY ("merged_into_order_id") REFERENCES "orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "order_lines" ADD CONSTRAINT "order_lines_station_id_fkey" FOREIGN KEY ("station_id") REFERENCES "kitchen_stations"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "order_lines" ADD CONSTRAINT "order_lines_remake_of_line_id_fkey" FOREIGN KEY ("remake_of_line_id") REFERENCES "order_lines"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "kitchen_tickets" ADD CONSTRAINT "kitchen_tickets_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "kitchen_tickets" ADD CONSTRAINT "kitchen_tickets_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "kitchen_tickets" ADD CONSTRAINT "kitchen_tickets_station_id_fkey" FOREIGN KEY ("station_id") REFERENCES "kitchen_stations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "kitchen_tickets" ADD CONSTRAINT "kitchen_tickets_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "kitchen_ticket_lines" ADD CONSTRAINT "kitchen_ticket_lines_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "kitchen_ticket_lines" ADD CONSTRAINT "kitchen_ticket_lines_ticket_id_fkey" FOREIGN KEY ("ticket_id") REFERENCES "kitchen_tickets"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "kitchen_ticket_lines" ADD CONSTRAINT "kitchen_ticket_lines_order_line_id_fkey" FOREIGN KEY ("order_line_id") REFERENCES "order_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "kitchen_send_batches" ADD CONSTRAINT "kitchen_send_batches_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "kitchen_send_batches" ADD CONSTRAINT "kitchen_send_batches_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tips" ADD CONSTRAINT "tips_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tips" ADD CONSTRAINT "tips_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tips" ADD CONSTRAINT "tips_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tips" ADD CONSTRAINT "tips_shift_id_fkey" FOREIGN KEY ("shift_id") REFERENCES "shifts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tips" ADD CONSTRAINT "tips_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "tips" ADD CONSTRAINT "tips_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

INSERT INTO "kitchen_stations" ("id", "tenant_id", "branch_id", "code", "name", "sort_order", "is_default", "is_active", "created_at", "updated_at")
SELECT gen_random_uuid()::text, b."tenant_id", b."id", 'BAR', 'Bar', 0, true, true, NOW(), NOW()
FROM "branches" b
WHERE NOT EXISTS (
  SELECT 1 FROM "kitchen_stations" ks WHERE ks."tenant_id" = b."tenant_id" AND ks."branch_id" = b."id" AND ks."code" = 'BAR'
);

UPDATE "menu_items" SET "station_id" = NULL
WHERE "station_id" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "kitchen_stations" ks WHERE ks."id" = "menu_items"."station_id");

UPDATE "menu_items" mi
SET "station_id" = sub."id"
FROM (
  SELECT DISTINCT ON (ks."tenant_id") ks."tenant_id", ks."id"
  FROM "kitchen_stations" ks
  WHERE ks."is_default" = true
  ORDER BY ks."tenant_id", ks."created_at"
) sub
WHERE mi."tenant_id" = sub."tenant_id" AND mi."station_id" IS NULL;

UPDATE "saas_plans" SET "features_json" = '["POS","INVENTORY","FINANCE","HRM","BUSINESS","PROMOTIONS","TABLES_KDS"]'::jsonb WHERE "code" = 'PRO';
UPDATE "saas_plans" SET "features_json" = '["POS","INVENTORY","FINANCE","HRM","BUSINESS","PROMOTIONS","AI_AGENT","TABLES_KDS"]'::jsonb WHERE "code" = 'CHAIN';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fnbosai_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
      "areas", "kitchen_stations", "tables", "table_sessions",
      "kitchen_tickets", "kitchen_ticket_lines", "kitchen_send_batches", "tips"
    TO fnbosai_app;
    REVOKE UPDATE, DELETE, TRUNCATE ON TABLE audit_logs FROM fnbosai_app;
  END IF;
END $$;