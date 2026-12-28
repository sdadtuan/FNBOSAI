-- CreateEnum
CREATE TYPE "AiConversationChannel" AS ENUM ('WEB', 'MOBILE');

-- CreateEnum
CREATE TYPE "AiMessageRole" AS ENUM ('USER', 'ASSISTANT', 'TOOL', 'SYSTEM');

-- CreateEnum
CREATE TYPE "AiDraftType" AS ENUM ('PO', 'PRICE', 'BOM', 'COMBO', 'ROSTER', 'MESSAGE');

-- CreateEnum
CREATE TYPE "AiDraftStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "AiAnomalyType" AS ENUM ('REFUND_SPIKE', 'MANUAL_DISCOUNT_SPIKE', 'BOM_WASTE', 'CASH_VARIANCE', 'FOOD_COST_HIGH', 'LABOR_COST_HIGH');

-- CreateEnum
CREATE TYPE "AiAnomalySeverity" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');

-- CreateEnum
CREATE TYPE "AiAnomalyStatus" AS ENUM ('OPEN', 'ACKNOWLEDGED', 'RESOLVED', 'DISMISSED');

-- CreateEnum
CREATE TYPE "AiBriefPeriodType" AS ENUM ('DAILY', 'WEEKLY');

-- CreateEnum
CREATE TYPE "AiUsageStatus" AS ENUM ('OK', 'FALLBACK', 'BUDGET_EXCEEDED', 'ERROR', 'DISABLED', 'TIMEOUT');

-- AlterTable
ALTER TABLE "tenants" ADD COLUMN     "ai_global_kill_switch" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "ai_conversations" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "branch_id" TEXT,
    "user_id" TEXT NOT NULL,
    "channel" "AiConversationChannel" NOT NULL DEFAULT 'WEB',
    "title" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_message_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_conversations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_messages" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "conversation_id" TEXT NOT NULL,
    "role" "AiMessageRole" NOT NULL,
    "content" TEXT NOT NULL,
    "tool_calls_json" JSONB,
    "sources_json" JSONB,
    "grounded_check" BOOLEAN,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_action_drafts" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "branch_id" TEXT,
    "draft_type" "AiDraftType" NOT NULL,
    "payload_json" JSONB NOT NULL,
    "reason" TEXT NOT NULL,
    "source_refs_json" JSONB,
    "status" "AiDraftStatus" NOT NULL DEFAULT 'PENDING',
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_by_ai_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewed_by" TEXT,
    "reviewed_at" TIMESTAMP(3),
    "review_note" TEXT,
    "applied_entity_id" TEXT,
    "audit_log_id" TEXT,

    CONSTRAINT "ai_action_drafts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_anomaly_alerts" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "branch_id" TEXT,
    "alert_type" "AiAnomalyType" NOT NULL,
    "severity" "AiAnomalySeverity" NOT NULL,
    "metric_value" DECIMAL(18,4) NOT NULL,
    "baseline_value" DECIMAL(18,4),
    "threshold" DECIMAL(18,4),
    "employee_id" TEXT,
    "explanation" TEXT NOT NULL,
    "status" "AiAnomalyStatus" NOT NULL DEFAULT 'OPEN',
    "detected_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "acknowledged_at" TIMESTAMP(3),
    "resolved_at" TIMESTAMP(3),

    CONSTRAINT "ai_anomaly_alerts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_briefs" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "branch_id" TEXT,
    "period_type" "AiBriefPeriodType" NOT NULL,
    "period_start" TIMESTAMP(3) NOT NULL,
    "content_md" TEXT NOT NULL,
    "metrics_json" JSONB NOT NULL,
    "channels" JSONB,
    "sent_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_briefs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_usage_logs" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "user_id" TEXT,
    "feature_code" TEXT NOT NULL,
    "model" TEXT,
    "prompt_tokens" INTEGER NOT NULL DEFAULT 0,
    "completion_tokens" INTEGER NOT NULL DEFAULT 0,
    "cost_usd" DECIMAL(12,6) NOT NULL DEFAULT 0,
    "latency_ms" INTEGER,
    "status" "AiUsageStatus" NOT NULL DEFAULT 'OK',
    "masked_prompt" TEXT,
    "tools_called_json" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_usage_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_tenant_budgets" (
    "tenant_id" TEXT NOT NULL,
    "daily_cap_usd" DECIMAL(12,4) NOT NULL,
    "monthly_cap_usd" DECIMAL(12,4) NOT NULL,
    "used_today_usd" DECIMAL(12,6) NOT NULL DEFAULT 0,
    "used_month_usd" DECIMAL(12,6) NOT NULL DEFAULT 0,
    "alert_50_sent" BOOLEAN NOT NULL DEFAULT false,
    "alert_80_sent" BOOLEAN NOT NULL DEFAULT false,
    "alert_100_sent" BOOLEAN NOT NULL DEFAULT false,
    "ai_enabled" BOOLEAN NOT NULL DEFAULT true,
    "kill_switch_by" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_tenant_budgets_pkey" PRIMARY KEY ("tenant_id")
);

-- CreateIndex
CREATE INDEX "ai_conversations_tenant_id_idx" ON "ai_conversations"("tenant_id");

-- CreateIndex
CREATE INDEX "ai_conversations_tenant_id_user_id_idx" ON "ai_conversations"("tenant_id", "user_id");

-- CreateIndex
CREATE INDEX "ai_messages_tenant_id_idx" ON "ai_messages"("tenant_id");

-- CreateIndex
CREATE INDEX "ai_messages_tenant_id_conversation_id_idx" ON "ai_messages"("tenant_id", "conversation_id");

-- CreateIndex
CREATE INDEX "ai_action_drafts_tenant_id_idx" ON "ai_action_drafts"("tenant_id");

-- CreateIndex
CREATE INDEX "ai_action_drafts_tenant_id_status_idx" ON "ai_action_drafts"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "ai_anomaly_alerts_tenant_id_idx" ON "ai_anomaly_alerts"("tenant_id");

-- CreateIndex
CREATE INDEX "ai_anomaly_alerts_tenant_id_status_idx" ON "ai_anomaly_alerts"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "ai_anomaly_alerts_tenant_id_branch_id_idx" ON "ai_anomaly_alerts"("tenant_id", "branch_id");

-- CreateIndex
CREATE INDEX "ai_briefs_tenant_id_idx" ON "ai_briefs"("tenant_id");

-- CreateIndex
CREATE INDEX "ai_briefs_tenant_id_period_type_period_start_idx" ON "ai_briefs"("tenant_id", "period_type", "period_start");

-- CreateIndex
CREATE INDEX "ai_usage_logs_tenant_id_idx" ON "ai_usage_logs"("tenant_id");

-- CreateIndex
CREATE INDEX "ai_usage_logs_tenant_id_created_at_idx" ON "ai_usage_logs"("tenant_id", "created_at");

-- AddForeignKey
ALTER TABLE "ai_conversations" ADD CONSTRAINT "ai_conversations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_conversations" ADD CONSTRAINT "ai_conversations_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_conversations" ADD CONSTRAINT "ai_conversations_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_messages" ADD CONSTRAINT "ai_messages_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_messages" ADD CONSTRAINT "ai_messages_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "ai_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_action_drafts" ADD CONSTRAINT "ai_action_drafts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_action_drafts" ADD CONSTRAINT "ai_action_drafts_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_action_drafts" ADD CONSTRAINT "ai_action_drafts_reviewed_by_fkey" FOREIGN KEY ("reviewed_by") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_anomaly_alerts" ADD CONSTRAINT "ai_anomaly_alerts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_anomaly_alerts" ADD CONSTRAINT "ai_anomaly_alerts_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_anomaly_alerts" ADD CONSTRAINT "ai_anomaly_alerts_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_briefs" ADD CONSTRAINT "ai_briefs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_briefs" ADD CONSTRAINT "ai_briefs_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_usage_logs" ADD CONSTRAINT "ai_usage_logs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_tenant_budgets" ADD CONSTRAINT "ai_tenant_budgets_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fnbosai_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
      "ai_conversations", "ai_messages", "ai_action_drafts", "ai_anomaly_alerts",
      "ai_briefs", "ai_usage_logs", "ai_tenant_budgets"
    TO fnbosai_app;
    REVOKE UPDATE, DELETE, TRUNCATE ON TABLE audit_logs FROM fnbosai_app;
  END IF;
END $$;
