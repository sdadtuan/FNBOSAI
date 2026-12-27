-- CreateEnum
CREATE TYPE "BaseUnit" AS ENUM ('ML', 'G', 'PIECE');

-- CreateEnum
CREATE TYPE "PrepStatus" AS ENUM ('QUEUED', 'IN_PROGRESS', 'DONE');

-- CreateEnum
CREATE TYPE "StockDocType" AS ENUM ('RECEIPT', 'ISSUE', 'SALE_BOM', 'RETURN', 'WASTE', 'STOCKTAKE', 'ADJUST');

-- CreateEnum
CREATE TYPE "StockDocStatus" AS ENUM ('DRAFT', 'POSTED');

-- CreateEnum
CREATE TYPE "StockCountStatus" AS ENUM ('DRAFT', 'PENDING', 'APPROVED');

-- AlterTable
ALTER TABLE "order_lines" ADD COLUMN     "bom_snapshot" JSONB,
ADD COLUMN     "cost_total" DECIMAL(18,4) NOT NULL DEFAULT 0,
ADD COLUMN     "prep_status" "PrepStatus" NOT NULL DEFAULT 'QUEUED';

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "stock_needs_review" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "stock_posted" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "tenants" ADD COLUMN     "allow_negative_stock" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "ingredients" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "base_unit" "BaseUnit" NOT NULL,
    "group_name" TEXT,
    "min_qty" DECIMAL(18,3) NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ingredients_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ingredient_units" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "ingredient_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "factor_to_base" DECIMAL(18,6) NOT NULL,

    CONSTRAINT "ingredient_units_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "warehouses" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "branch_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "is_default" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "warehouses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recipes" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "menu_item_id" TEXT,
    "variant_id" TEXT,
    "option_id" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "waste_pct" DECIMAL(8,3) NOT NULL DEFAULT 0,
    "effective_from" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "recipes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recipe_lines" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "recipe_id" TEXT NOT NULL,
    "ingredient_id" TEXT NOT NULL,
    "qty_base" DECIMAL(18,3) NOT NULL,

    CONSTRAINT "recipe_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_balances" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "warehouse_id" TEXT NOT NULL,
    "ingredient_id" TEXT NOT NULL,
    "qty_base" DECIMAL(18,3) NOT NULL DEFAULT 0,
    "avg_cost" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "stock_balances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_docs" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "branch_id" TEXT NOT NULL,
    "warehouse_id" TEXT NOT NULL,
    "doc_no" TEXT NOT NULL,
    "doc_type" "StockDocType" NOT NULL,
    "status" "StockDocStatus" NOT NULL DEFAULT 'DRAFT',
    "ref_order_id" TEXT,
    "ref_doc_id" TEXT,
    "supplier_name" TEXT,
    "note" TEXT,
    "posted_at" TIMESTAMP(3),
    "posted_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "stock_docs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_doc_lines" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "stock_doc_id" TEXT NOT NULL,
    "ingredient_id" TEXT NOT NULL,
    "qty_base" DECIMAL(18,3) NOT NULL,
    "unit_cost" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "amount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "lot_no" TEXT,
    "expiry_date" TIMESTAMP(3),
    "input_qty" DECIMAL(18,3),
    "input_unit" TEXT,

    CONSTRAINT "stock_doc_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_counts" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "warehouse_id" TEXT NOT NULL,
    "status" "StockCountStatus" NOT NULL DEFAULT 'DRAFT',
    "created_by" TEXT NOT NULL,
    "approved_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "stock_counts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_count_lines" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "stock_count_id" TEXT NOT NULL,
    "ingredient_id" TEXT NOT NULL,
    "book_qty" DECIMAL(18,3) NOT NULL,
    "counted_qty" DECIMAL(18,3) NOT NULL,

    CONSTRAINT "stock_count_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_ledger" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "warehouse_id" TEXT NOT NULL,
    "ingredient_id" TEXT NOT NULL,
    "stock_doc_id" TEXT NOT NULL,
    "qty_change" DECIMAL(18,3) NOT NULL,
    "qty_after" DECIMAL(18,3) NOT NULL,
    "unit_cost" DECIMAL(18,4) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_ledger_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_thresholds" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "warehouse_id" TEXT NOT NULL,
    "ingredient_id" TEXT NOT NULL,
    "min_qty" DECIMAL(18,3) NOT NULL,

    CONSTRAINT "stock_thresholds_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outbox_events" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "payload_json" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sent_at" TIMESTAMP(3),

    CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ingredients_tenant_id_idx" ON "ingredients"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "ingredients_tenant_id_sku_key" ON "ingredients"("tenant_id", "sku");

-- CreateIndex
CREATE INDEX "ingredient_units_tenant_id_idx" ON "ingredient_units"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "ingredient_units_tenant_id_ingredient_id_name_key" ON "ingredient_units"("tenant_id", "ingredient_id", "name");

-- CreateIndex
CREATE INDEX "warehouses_tenant_id_idx" ON "warehouses"("tenant_id");

-- CreateIndex
CREATE INDEX "warehouses_tenant_id_branch_id_idx" ON "warehouses"("tenant_id", "branch_id");

-- CreateIndex
CREATE UNIQUE INDEX "warehouses_tenant_id_branch_id_name_key" ON "warehouses"("tenant_id", "branch_id", "name");

-- CreateIndex
CREATE INDEX "recipes_tenant_id_idx" ON "recipes"("tenant_id");

-- CreateIndex
CREATE INDEX "recipes_tenant_id_menu_item_id_variant_id_idx" ON "recipes"("tenant_id", "menu_item_id", "variant_id");

-- CreateIndex
CREATE INDEX "recipes_tenant_id_option_id_idx" ON "recipes"("tenant_id", "option_id");

-- CreateIndex
CREATE INDEX "recipe_lines_tenant_id_idx" ON "recipe_lines"("tenant_id");

-- CreateIndex
CREATE INDEX "recipe_lines_tenant_id_recipe_id_idx" ON "recipe_lines"("tenant_id", "recipe_id");

-- CreateIndex
CREATE INDEX "stock_balances_tenant_id_idx" ON "stock_balances"("tenant_id");

-- CreateIndex
CREATE INDEX "stock_balances_tenant_id_warehouse_id_idx" ON "stock_balances"("tenant_id", "warehouse_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_balances_warehouse_id_ingredient_id_key" ON "stock_balances"("warehouse_id", "ingredient_id");

-- CreateIndex
CREATE INDEX "stock_docs_tenant_id_idx" ON "stock_docs"("tenant_id");

-- CreateIndex
CREATE INDEX "stock_docs_tenant_id_branch_id_created_at_idx" ON "stock_docs"("tenant_id", "branch_id", "created_at");

-- CreateIndex
CREATE INDEX "stock_docs_tenant_id_ref_order_id_idx" ON "stock_docs"("tenant_id", "ref_order_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_docs_tenant_id_doc_no_key" ON "stock_docs"("tenant_id", "doc_no");

-- CreateIndex
CREATE INDEX "stock_doc_lines_tenant_id_idx" ON "stock_doc_lines"("tenant_id");

-- CreateIndex
CREATE INDEX "stock_doc_lines_tenant_id_stock_doc_id_idx" ON "stock_doc_lines"("tenant_id", "stock_doc_id");

-- CreateIndex
CREATE INDEX "stock_counts_tenant_id_idx" ON "stock_counts"("tenant_id");

-- CreateIndex
CREATE INDEX "stock_count_lines_tenant_id_idx" ON "stock_count_lines"("tenant_id");

-- CreateIndex
CREATE INDEX "stock_ledger_tenant_id_idx" ON "stock_ledger"("tenant_id");

-- CreateIndex
CREATE INDEX "stock_ledger_tenant_id_warehouse_id_ingredient_id_created_a_idx" ON "stock_ledger"("tenant_id", "warehouse_id", "ingredient_id", "created_at");

-- CreateIndex
CREATE INDEX "stock_thresholds_tenant_id_idx" ON "stock_thresholds"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_thresholds_warehouse_id_ingredient_id_key" ON "stock_thresholds"("warehouse_id", "ingredient_id");

-- CreateIndex
CREATE INDEX "outbox_events_tenant_id_idx" ON "outbox_events"("tenant_id");

-- CreateIndex
CREATE INDEX "outbox_events_tenant_id_status_idx" ON "outbox_events"("tenant_id", "status");

-- AddForeignKey
ALTER TABLE "ingredients" ADD CONSTRAINT "ingredients_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ingredient_units" ADD CONSTRAINT "ingredient_units_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ingredient_units" ADD CONSTRAINT "ingredient_units_ingredient_id_fkey" FOREIGN KEY ("ingredient_id") REFERENCES "ingredients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warehouses" ADD CONSTRAINT "warehouses_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warehouses" ADD CONSTRAINT "warehouses_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recipes" ADD CONSTRAINT "recipes_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recipe_lines" ADD CONSTRAINT "recipe_lines_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recipe_lines" ADD CONSTRAINT "recipe_lines_recipe_id_fkey" FOREIGN KEY ("recipe_id") REFERENCES "recipes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recipe_lines" ADD CONSTRAINT "recipe_lines_ingredient_id_fkey" FOREIGN KEY ("ingredient_id") REFERENCES "ingredients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_balances" ADD CONSTRAINT "stock_balances_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_balances" ADD CONSTRAINT "stock_balances_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_balances" ADD CONSTRAINT "stock_balances_ingredient_id_fkey" FOREIGN KEY ("ingredient_id") REFERENCES "ingredients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_docs" ADD CONSTRAINT "stock_docs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_docs" ADD CONSTRAINT "stock_docs_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_docs" ADD CONSTRAINT "stock_docs_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_doc_lines" ADD CONSTRAINT "stock_doc_lines_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_doc_lines" ADD CONSTRAINT "stock_doc_lines_stock_doc_id_fkey" FOREIGN KEY ("stock_doc_id") REFERENCES "stock_docs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_doc_lines" ADD CONSTRAINT "stock_doc_lines_ingredient_id_fkey" FOREIGN KEY ("ingredient_id") REFERENCES "ingredients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_counts" ADD CONSTRAINT "stock_counts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_counts" ADD CONSTRAINT "stock_counts_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_count_lines" ADD CONSTRAINT "stock_count_lines_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_count_lines" ADD CONSTRAINT "stock_count_lines_stock_count_id_fkey" FOREIGN KEY ("stock_count_id") REFERENCES "stock_counts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_count_lines" ADD CONSTRAINT "stock_count_lines_ingredient_id_fkey" FOREIGN KEY ("ingredient_id") REFERENCES "ingredients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_ledger" ADD CONSTRAINT "stock_ledger_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_ledger" ADD CONSTRAINT "stock_ledger_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_ledger" ADD CONSTRAINT "stock_ledger_ingredient_id_fkey" FOREIGN KEY ("ingredient_id") REFERENCES "ingredients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_thresholds" ADD CONSTRAINT "stock_thresholds_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_thresholds" ADD CONSTRAINT "stock_thresholds_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_thresholds" ADD CONSTRAINT "stock_thresholds_ingredient_id_fkey" FOREIGN KEY ("ingredient_id") REFERENCES "ingredients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "outbox_events" ADD CONSTRAINT "outbox_events_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
