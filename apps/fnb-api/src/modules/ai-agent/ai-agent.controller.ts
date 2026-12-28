import { Body, Controller, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { TenantGuard } from '../../common/guards/tenant.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AuthUser } from '../../common/types';
import { AiOrchestratorService } from './ai-orchestrator.service';
import { AiAnomalyService } from './ai-anomaly.service';
import { AiBriefService } from './ai-brief.service';
import { AiDraftsService } from './ai-drafts.service';
import { AiBudgetService } from './ai-budget.service';
import { AiCopilotGuard } from './ai-copilot.guard';
import { AnomalyListQuery, AnomalyStatusDto, BriefGenerateDto, ChatDto, DraftRejectDto } from './dto';

@Controller('ai-agent')
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard, AiCopilotGuard)
export class AiAgentController {
  constructor(
    private readonly orchestrator: AiOrchestratorService,
    private readonly anomalies: AiAnomalyService,
    private readonly briefs: AiBriefService,
    private readonly drafts: AiDraftsService,
    private readonly budget: AiBudgetService,
  ) {}

  @Post('chat')
  chat(@CurrentUser() user: AuthUser, @Body() dto: ChatDto) {
    return this.orchestrator.chat(user, dto);
  }

  @Get('budget')
  budgetMe(@CurrentUser() user: AuthUser) {
    return this.budget.snapshot(user.tenantId);
  }

  @Get('conversations')
  conversations(@CurrentUser() user: AuthUser) {
    return this.orchestrator.listConversations(user);
  }

  @Get('anomalies')
  listAnomalies(@CurrentUser() user: AuthUser, @Query() q: AnomalyListQuery) {
    return this.anomalies.list(user, q);
  }

  @Post('anomalies/scan')
  scanAnomalies(@CurrentUser() user: AuthUser, @Query('branchId') branchId?: string) {
    return this.anomalies.scan(user, branchId);
  }

  @Put('anomalies/:id/status')
  anomalyStatus(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: AnomalyStatusDto) {
    return this.anomalies.setStatus(user, id, dto.status);
  }

  @Get('briefs')
  listBriefs(@CurrentUser() user: AuthUser, @Query('periodType') periodType?: 'DAILY' | 'WEEKLY') {
    return this.briefs.list(user, periodType);
  }

  @Post('briefs/generate')
  generateBrief(@CurrentUser() user: AuthUser, @Body() dto: BriefGenerateDto) {
    return this.briefs.generate(user, dto.periodType ?? 'DAILY', dto.branchId);
  }

  @Get('drafts')
  listDrafts(@CurrentUser() user: AuthUser, @Query('status') status?: 'PENDING') {
    return this.drafts.list(user, status);
  }

  @Post('drafts/:id/approve')
  approveDraft(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body?: { note?: string }) {
    return this.drafts.approve(user, id, body?.note);
  }

  @Post('drafts/:id/reject')
  rejectDraft(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: DraftRejectDto) {
    return this.drafts.reject(user, id, dto.note);
  }
}