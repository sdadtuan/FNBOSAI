-- DropIndex
DROP INDEX "order_voids_refunds_order_id_key";

-- AlterTable
ALTER TABLE "order_voids_refunds" ADD COLUMN "idempotency_key" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "order_voids_refunds_tenant_id_idempotency_key_key" ON "order_voids_refunds"("tenant_id", "idempotency_key");

-- AlterTable
ALTER TABLE "orders" ADD COLUMN "pending_period_review" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "stock_counts" ADD COLUMN "occurred_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
