-- CreateEnum
CREATE TYPE "KpiPeriodType" AS ENUM ('DAY', 'MONTH');

-- CreateEnum
CREATE TYPE "KpiMetric" AS ENUM ('REVENUE', 'ORDERS', 'AOV', 'GROSS_PROFIT');

-- CreateEnum
CREATE TYPE "MenuQuadrant" AS ENUM ('STAR', 'PLOWHORSE', 'PUZZLE', 'DOG');

-- CreateEnum
CREATE TYPE "PromotionType" AS ENUM ('PERCENT', 'AMOUNT', 'FIXED_PRICE', 'BUY_X_GET_Y');

-- CreateEnum
CREATE TYPE "BillingCycle" AS ENUM ('MONTHLY', 'YEARLY');

-- CreateEnum
CREATE TYPE "SubscriptionStatus" AS ENUM ('TRIAL', 'ACTIVE', 'CANCELLED');

-- CreateEnum
CREATE TYPE "SaasInvoiceStatus" AS ENUM ('ISSUED', 'PAID', 'VOID');

-- CreateEnum
CREATE TYPE "SupportSessionStatus" AS ENUM ('PENDING', 'ACTIVE', 'CLOSED', 'REJECTED');

-- AlterEnum
ALTER TYPE "TenantStatus" ADD VALUE 'CANCELLED';

-- AlterTable
ALTER TABLE "order_lines" ADD COLUMN     "combo_id" TEXT,
ADD COLUMN     "combo_instance_id" TEXT,
ADD COLUMN     "discount_amount" DECIMAL(18,0) NOT NULL DEFAULT 0,
ADD COLUMN     "price_source" TEXT NOT NULL DEFAULT 'STANDARD';

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "manual_discount" DECIMAL(18,0) NOT NULL DEFAULT 0,
ADD COLUMN     "promotion_discount" DECIMAL(18,0) NOT NULL DEFAULT 0,
ADD COLUMN     "voucher_id" TEXT;

-- AlterTable
ALTER TABLE "tenants" ADD COLUMN     "is_platform" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "kpi_targets" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "branch_id" TEXT NOT NULL,
    "period_type" "KpiPeriodType" NOT NULL,
    "period_key" TEXT NOT NULL,
    "metric" "KpiMetric" NOT NULL,
    "target_value" DECIMAL(18,2) NOT NULL,
    "owner_employee_id" TEXT,
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "kpi_targets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "menu_engineering_results" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "branch_id" TEXT,
    "period_key" TEXT NOT NULL,
    "menu_item_id" TEXT NOT NULL,
    "item_name" TEXT NOT NULL,
    "qty_sold" INTEGER NOT NULL,
    "revenue" DECIMAL(18,0) NOT NULL,
    "cost" DECIMAL(18,2) NOT NULL,
    "unit_margin" DECIMAL(18,2) NOT NULL,
    "quadrant" "MenuQuadrant" NOT NULL,
    "avg_qty" DECIMAL(18,4) NOT NULL,
    "avg_margin" DECIMAL(18,2) NOT NULL,
    "computed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "menu_engineering_results_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "promotions" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "PromotionType" NOT NULL,
    "value" DECIMAL(18,2) NOT NULL,
    "priority" INTEGER NOT NULL DEFAULT 0,
    "exclusive" BOOLEAN NOT NULL DEFAULT false,
    "requires_voucher" BOOLEAN NOT NULL DEFAULT false,
    "min_subtotal" DECIMAL(18,0) NOT NULL DEFAULT 0,
    "max_discount" DECIMAL(18,0),
    "buy_qty" INTEGER,
    "get_qty" INTEGER,
    "branch_ids" JSONB,
    "order_types" JSONB,
    "days_of_week" JSONB,
    "start_time" TEXT,
    "end_time" TEXT,
    "start_at" TIMESTAMP(3) NOT NULL,
    "end_at" TIMESTAMP(3) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "promotions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "promotion_rules" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "promotion_id" TEXT NOT NULL,
    "menu_item_id" TEXT,
    "variant_id" TEXT,
    "category_id" TEXT,

    CONSTRAINT "promotion_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vouchers" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "promotion_id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "batch_no" TEXT,
    "max_uses" INTEGER NOT NULL DEFAULT 1,
    "used_count" INTEGER NOT NULL DEFAULT 0,
    "expires_at" TIMESTAMP(3),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vouchers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "combos" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "price" INTEGER NOT NULL,
    "branch_ids" JSONB,
    "start_at" TIMESTAMP(3),
    "end_at" TIMESTAMP(3),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "combos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "combo_items" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "combo_id" TEXT NOT NULL,
    "menu_item_id" TEXT NOT NULL,
    "variant_id" TEXT,
    "qty" INTEGER NOT NULL DEFAULT 1,
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "combo_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_discounts" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "order_id" TEXT NOT NULL,
    "promotion_id" TEXT,
    "voucher_id" TEXT,
    "name" TEXT NOT NULL,
    "amount" DECIMAL(18,0) NOT NULL,
    "allocation_json" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_discounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "saas_plans" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "price_monthly" DECIMAL(18,0) NOT NULL,
    "price_yearly" DECIMAL(18,0) NOT NULL,
    "max_branches" INTEGER,
    "max_pos_devices" INTEGER,
    "features_json" JSONB NOT NULL,
    "trial_days" INTEGER NOT NULL DEFAULT 14,
    "grace_days" INTEGER NOT NULL DEFAULT 7,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "saas_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant_subscriptions" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "plan_id" TEXT NOT NULL,
    "billing_cycle" "BillingCycle" NOT NULL,
    "status" "SubscriptionStatus" NOT NULL,
    "price" DECIMAL(18,0) NOT NULL,
    "start_at" TIMESTAMP(3) NOT NULL,
    "end_at" TIMESTAMP(3) NOT NULL,
    "grace_days" INTEGER NOT NULL,
    "is_current" BOOLEAN NOT NULL DEFAULT true,
    "cancelled_at" TIMESTAMP(3),
    "note" TEXT,
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tenant_subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "feature_flags" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT,
    "plan_id" TEXT,
    "feature_code" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "updated_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "feature_flags_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_sessions" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "requested_by" TEXT NOT NULL,
    "requested_by_email" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "duration_minutes" INTEGER NOT NULL,
    "status" "SupportSessionStatus" NOT NULL DEFAULT 'PENDING',
    "approved_by" TEXT,
    "approved_at" TIMESTAMP(3),
    "expires_at" TIMESTAMP(3),
    "closed_by" TEXT,
    "closed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "support_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "saas_invoices" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "subscription_id" TEXT NOT NULL,
    "invoice_no" TEXT NOT NULL,
    "period_start" TIMESTAMP(3) NOT NULL,
    "period_end" TIMESTAMP(3) NOT NULL,
    "amount" DECIMAL(18,0) NOT NULL,
    "status" "SaasInvoiceStatus" NOT NULL DEFAULT 'ISSUED',
    "issued_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "paid_at" TIMESTAMP(3),
    "method" TEXT,
    "note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "saas_invoices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "kpi_targets_tenant_id_idx" ON "kpi_targets"("tenant_id");

-- CreateIndex
CREATE INDEX "kpi_targets_tenant_id_branch_id_period_key_idx" ON "kpi_targets"("tenant_id", "branch_id", "period_key");

-- CreateIndex
CREATE UNIQUE INDEX "kpi_targets_tenant_id_branch_id_period_type_period_key_metr_key" ON "kpi_targets"("tenant_id", "branch_id", "period_type", "period_key", "metric");

-- CreateIndex
CREATE INDEX "menu_engineering_results_tenant_id_idx" ON "menu_engineering_results"("tenant_id");

-- CreateIndex
CREATE INDEX "menu_engineering_results_tenant_id_period_key_idx" ON "menu_engineering_results"("tenant_id", "period_key");

-- CreateIndex
CREATE INDEX "promotions_tenant_id_idx" ON "promotions"("tenant_id");

-- CreateIndex
CREATE INDEX "promotions_tenant_id_is_active_start_at_end_at_idx" ON "promotions"("tenant_id", "is_active", "start_at", "end_at");

-- CreateIndex
CREATE UNIQUE INDEX "promotions_tenant_id_code_key" ON "promotions"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "promotion_rules_tenant_id_idx" ON "promotion_rules"("tenant_id");

-- CreateIndex
CREATE INDEX "promotion_rules_tenant_id_promotion_id_idx" ON "promotion_rules"("tenant_id", "promotion_id");

-- CreateIndex
CREATE INDEX "vouchers_tenant_id_idx" ON "vouchers"("tenant_id");

-- CreateIndex
CREATE INDEX "vouchers_tenant_id_promotion_id_idx" ON "vouchers"("tenant_id", "promotion_id");

-- CreateIndex
CREATE UNIQUE INDEX "vouchers_tenant_id_code_key" ON "vouchers"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "combos_tenant_id_idx" ON "combos"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "combos_tenant_id_code_key" ON "combos"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "combo_items_tenant_id_idx" ON "combo_items"("tenant_id");

-- CreateIndex
CREATE INDEX "combo_items_tenant_id_combo_id_idx" ON "combo_items"("tenant_id", "combo_id");

-- CreateIndex
CREATE INDEX "order_discounts_tenant_id_idx" ON "order_discounts"("tenant_id");

-- CreateIndex
CREATE INDEX "order_discounts_tenant_id_order_id_idx" ON "order_discounts"("tenant_id", "order_id");

-- CreateIndex
CREATE INDEX "order_discounts_tenant_id_promotion_id_idx" ON "order_discounts"("tenant_id", "promotion_id");

-- CreateIndex
CREATE UNIQUE INDEX "saas_plans_code_key" ON "saas_plans"("code");

-- CreateIndex
CREATE INDEX "tenant_subscriptions_tenant_id_idx" ON "tenant_subscriptions"("tenant_id");

-- CreateIndex
CREATE INDEX "tenant_subscriptions_tenant_id_is_current_idx" ON "tenant_subscriptions"("tenant_id", "is_current");

-- CreateIndex
CREATE INDEX "feature_flags_tenant_id_idx" ON "feature_flags"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "feature_flags_tenant_id_feature_code_key" ON "feature_flags"("tenant_id", "feature_code");

-- CreateIndex
CREATE UNIQUE INDEX "feature_flags_plan_id_feature_code_key" ON "feature_flags"("plan_id", "feature_code");

-- CreateIndex
CREATE INDEX "support_sessions_tenant_id_idx" ON "support_sessions"("tenant_id");

-- CreateIndex
CREATE INDEX "support_sessions_tenant_id_status_idx" ON "support_sessions"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "saas_invoices_invoice_no_key" ON "saas_invoices"("invoice_no");

-- CreateIndex
CREATE INDEX "saas_invoices_tenant_id_idx" ON "saas_invoices"("tenant_id");

-- CreateIndex
CREATE INDEX "saas_invoices_tenant_id_status_idx" ON "saas_invoices"("tenant_id", "status");

-- AddForeignKey
ALTER TABLE "kpi_targets" ADD CONSTRAINT "kpi_targets_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kpi_targets" ADD CONSTRAINT "kpi_targets_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "menu_engineering_results" ADD CONSTRAINT "menu_engineering_results_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotions" ADD CONSTRAINT "promotions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_rules" ADD CONSTRAINT "promotion_rules_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_rules" ADD CONSTRAINT "promotion_rules_promotion_id_fkey" FOREIGN KEY ("promotion_id") REFERENCES "promotions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vouchers" ADD CONSTRAINT "vouchers_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vouchers" ADD CONSTRAINT "vouchers_promotion_id_fkey" FOREIGN KEY ("promotion_id") REFERENCES "promotions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "combos" ADD CONSTRAINT "combos_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "combo_items" ADD CONSTRAINT "combo_items_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "combo_items" ADD CONSTRAINT "combo_items_combo_id_fkey" FOREIGN KEY ("combo_id") REFERENCES "combos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "combo_items" ADD CONSTRAINT "combo_items_menu_item_id_fkey" FOREIGN KEY ("menu_item_id") REFERENCES "menu_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_discounts" ADD CONSTRAINT "order_discounts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_discounts" ADD CONSTRAINT "order_discounts_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_subscriptions" ADD CONSTRAINT "tenant_subscriptions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_subscriptions" ADD CONSTRAINT "tenant_subscriptions_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "saas_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "feature_flags" ADD CONSTRAINT "feature_flags_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "feature_flags" ADD CONSTRAINT "feature_flags_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "saas_plans"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_sessions" ADD CONSTRAINT "support_sessions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "saas_invoices" ADD CONSTRAINT "saas_invoices_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "saas_invoices" ADD CONSTRAINT "saas_invoices_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "tenant_subscriptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- RenameIndex
ALTER INDEX "payroll_adjustments_tenant_id_payroll_run_id_employee_id_period" RENAME TO "payroll_adjustments_tenant_id_payroll_run_id_employee_id_pe_key";


-- Existing discounts were all manual (FN-0605) before promotions existed.
UPDATE "orders" SET "manual_discount" = "discount_total" WHERE "discount_total" <> 0;

-- Runtime role: CRUD on step-7 tables only; audit_logs stays SELECT/INSERT.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fnbosai_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
      "kpi_targets", "menu_engineering_results", "promotions", "promotion_rules", "vouchers",
      "combos", "combo_items", "order_discounts", "saas_plans", "tenant_subscriptions",
      "feature_flags", "support_sessions", "saas_invoices"
    TO fnbosai_app;
    REVOKE UPDATE, DELETE, TRUNCATE ON TABLE audit_logs FROM fnbosai_app;
  END IF;
END $$;
