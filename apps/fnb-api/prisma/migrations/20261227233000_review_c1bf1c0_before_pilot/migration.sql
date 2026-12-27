-- AlterEnum
ALTER TYPE "AttendanceMethod" ADD VALUE 'MANUAL';

-- AlterTable
ALTER TABLE "attendance_logs" ALTER COLUMN "device_id" DROP NOT NULL;

-- AlterTable
ALTER TABLE "pay_rules" ADD COLUMN "standard_hours_month" DECIMAL(8,2);

-- CreateTable
CREATE TABLE "attendance_log_revisions" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "attendance_log_id" TEXT NOT NULL,
    "adjustment_id" TEXT NOT NULL,
    "previous_punched_at" TIMESTAMP(3) NOT NULL,
    "new_punched_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attendance_log_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "attendance_log_revisions_tenant_id_adjustment_id_idx" ON "attendance_log_revisions"("tenant_id", "adjustment_id");
