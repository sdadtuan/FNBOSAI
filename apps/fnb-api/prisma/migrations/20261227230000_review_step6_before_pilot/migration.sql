-- AlterTable
ALTER TABLE "shift_templates" ADD COLUMN "min_staff" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "attendance_adjustments" ADD COLUMN "requested_in" TEXT;
ALTER TABLE "attendance_adjustments" ADD COLUMN "requested_out" TEXT;

-- AlterTable
ALTER TABLE "pay_rules" ADD COLUMN "late_penalty_max" DECIMAL(18,2) NOT NULL DEFAULT 200000;

-- AlterTable
ALTER TABLE "salary_advances" ADD COLUMN "idempotency_key" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "salary_advances_tenant_id_idempotency_key_key" ON "salary_advances"("tenant_id", "idempotency_key");

-- AlterTable
ALTER TABLE "payroll_adjustments" ADD COLUMN "applied_at" TIMESTAMP(3);

-- CreateIndex
CREATE UNIQUE INDEX "payroll_adjustments_tenant_id_payroll_run_id_employee_id_period_reason_key" ON "payroll_adjustments"("tenant_id", "payroll_run_id", "employee_id", "period", "reason");

-- CreateTable
CREATE TABLE "payroll_payments" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "payroll_run_id" TEXT NOT NULL,
    "cashbook_entry_id" TEXT,
    "amount" DECIMAL(18,2) NOT NULL,
    "cash_account_type" TEXT NOT NULL,
    "created_by_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payroll_payments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payroll_payments_payroll_run_id_key" ON "payroll_payments"("payroll_run_id");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_payments_tenant_id_payroll_run_id_key" ON "payroll_payments"("tenant_id", "payroll_run_id");

-- CreateIndex
CREATE INDEX "payroll_payments_tenant_id_idx" ON "payroll_payments"("tenant_id");

-- AddForeignKey
ALTER TABLE "payroll_payments" ADD CONSTRAINT "payroll_payments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_payments" ADD CONSTRAINT "payroll_payments_payroll_run_id_fkey" FOREIGN KEY ("payroll_run_id") REFERENCES "payroll_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
