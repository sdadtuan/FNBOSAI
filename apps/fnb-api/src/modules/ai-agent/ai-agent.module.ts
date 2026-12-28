import { Module } from '@nestjs/common';
import { AuditModule } from '../core/audit/audit.module';
import { ReportsModule } from '../reports/reports.module';
import { FinanceModule } from '../finance/finance.module';
import { HrmModule } from '../hrm/hrm.module';
import { BusinessModule } from '../business/business.module';
import { AiAgentController } from './ai-agent.controller';
import { AiOrchestratorService } from './ai-orchestrator.service';
import { AiToolsService } from './ai-tools.service';
import { AiBudgetService } from './ai-budget.service';
import { LlmAdapter } from './llm.adapter';
import { AiAnomalyService } from './ai-anomaly.service';
import { AiBriefService } from './ai-brief.service';
import { AiDraftsService } from './ai-drafts.service';
import { AiCopilotGuard } from './ai-copilot.guard';

@Module({
  imports: [AuditModule, ReportsModule, FinanceModule, HrmModule, BusinessModule],
  controllers: [AiAgentController],
  providers: [
    AiOrchestratorService,
    AiToolsService,
    AiBudgetService,
    LlmAdapter,
    AiAnomalyService,
    AiBriefService,
    AiDraftsService,
    AiCopilotGuard,
  ],
  exports: [AiBudgetService, AiDraftsService, AiAnomalyService],
})
export class AiAgentModule {}