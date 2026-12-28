import {
  Body,
  Controller,
  Get,
  Ip,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AuthUser } from '../../common/types';
import { PrismaService } from '../../prisma/prisma.service';
import { SupportSessionsService } from '../saas/support-sessions.service';
import { BusinessService } from '../business/business.service';
import { PlatformAdminGuard } from './platform-admin.guard';
import { SuperAdminService } from './super-admin.service';
import { AiBudgetService } from '../ai-agent/ai-budget.service';
import { AuditService } from '../core/audit/audit.service';
import {
  AdjustSubscriptionDto,
  ChangeSubscriptionDto,
  FeatureFlagDto,
  OnboardTenantDto,
  PayInvoiceDto,
  PlanDto,
  RenewSubscriptionDto,
  SampleDataDto,
  SupportRequestDto,
  TenantStatusDto,
  UpdatePlanDto,
  UpdateTenantDto,
} from './dto';

@Controller('super-admin')
@UseGuards(JwtAuthGuard, PlatformAdminGuard)
export class SuperAdminController {
  constructor(
    private readonly aiBudget: AiBudgetService,
    private readonly audit: AuditService,
    private readonly service: SuperAdminService,
    private readonly sessions: SupportSessionsService,
    private readonly business: BusinessService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('dashboard')
  dashboard() {
    return this.service.dashboard();
  }

  @Get('plans')
  plans() {
    return this.service.listPlans();
  }

  @Post('plans')
  createPlan(@CurrentUser() admin: AuthUser, @Body() dto: PlanDto) {
    return this.service.createPlan(admin, dto);
  }

  @Patch('plans/:id')
  updatePlan(@CurrentUser() admin: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdatePlanDto) {
    return this.service.updatePlan(admin, id, dto);
  }

  @Put('plans/:id/features')
  setPlanFeature(@CurrentUser() admin: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: FeatureFlagDto) {
    return this.service.setPlanFeature(admin, id, dto.featureCode, dto.enabled);
  }

  @Get('tenants')
  tenants() {
    return this.service.listTenants();
  }

  @Post('tenants')
  onboard(@CurrentUser() admin: AuthUser, @Body() dto: OnboardTenantDto) {
    return this.service.onboard(admin, dto);
  }

  @Get('tenants/:id')
  tenant(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.getTenant(id);
  }

  @Patch('tenants/:id')
  updateTenant(@CurrentUser() admin: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateTenantDto) {
    return this.service.updateTenant(admin, id, dto);
  }

  @Post('tenants/:id/status')
  setStatus(@CurrentUser() admin: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TenantStatusDto) {
    return this.service.setStatus(admin, id, dto);
  }

  @Post('tenants/:id/sample-data')
  sample(@CurrentUser() admin: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SampleDataDto) {
    return this.service.applySample(admin, id, dto.kind);
  }

  @Put('tenants/:id/features')
  setFeature(@CurrentUser() admin: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: FeatureFlagDto) {
    return this.service.setTenantFeature(admin, id, dto.featureCode, dto.enabled);
  }

  @Post('tenants/:id/subscription')
  changeSubscription(
    @CurrentUser() admin: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ChangeSubscriptionDto,
  ) {
    return this.service.changeSubscription(admin, id, dto);
  }

  @Post('tenants/:id/subscription/renew')
  renew(@CurrentUser() admin: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RenewSubscriptionDto) {
    return this.service.renew(admin, id, dto.cycles ?? 1);
  }

  @Patch('tenants/:id/subscription')
  adjust(@CurrentUser() admin: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AdjustSubscriptionDto) {
    return this.service.adjustSubscription(admin, id, dto);
  }

  @Get('invoices')
  invoices(@Query('tenantId') tenantId?: string, @Query('status') status?: string) {
    return this.service.listInvoices(tenantId, status);
  }

  @Post('invoices/:id/pay')
  pay(@CurrentUser() admin: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PayInvoiceDto) {
    return this.service.payInvoice(admin, id, dto);
  }

  @Post('invoices/:id/void')
  void(@CurrentUser() admin: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: { note?: string }) {
    return this.service.voidInvoice(admin, id, String(body?.note ?? '').slice(0, 500));
  }

  // ---------- BR-22 support access ----------

  @Get('support-sessions')
  supportSessions(@Query('tenantId') tenantId?: string) {
    return this.sessions.listAll(tenantId);
  }

  @Post('tenants/:id/support-sessions')
  async requestSupport(
    @CurrentUser() admin: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SupportRequestDto,
  ) {
    return this.sessions.request(admin, await this.service.adminEmail(admin), id, dto);
  }

  @Post('support-sessions/:id/close')
  closeSupport(@CurrentUser() admin: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.sessions.closeByAdmin(admin, id);
  }

  @Get('tenants/:id/support/dashboard')
  async supportDashboard(
    @CurrentUser() admin: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Ip() ip: string,
    @Query('branchId') branchId?: string,
  ) {
    await this.sessions.assertActiveAccess(admin, id, 'owner-dashboard', ip);
    return this.business.ownerDashboard(this.supportViewer(admin, id), { branchId });
  }

  @Get('tenants/:id/support/orders')
  async supportOrders(@CurrentUser() admin: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Ip() ip: string) {
    await this.sessions.assertActiveAccess(admin, id, 'recent-orders', ip);
    return this.prisma.order.findMany({
      where: { tenantId: id },
      select: {
        id: true, orderNo: true, branchId: true, status: true, orderType: true,
        subtotal: true, discountTotal: true, grandTotal: true, createdAt: true, paidAt: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }

  @Get('ai/usage')
  async aiUsage() {
    const grouped = await this.prisma.aiUsageLog.groupBy({
      by: ['tenantId'],
      _sum: { costUsd: true, promptTokens: true, completionTokens: true },
      _count: { _all: true },
    });
    const tenants = await this.prisma.tenant.findMany({
      where: { id: { in: grouped.map((g) => g.tenantId) } },
      select: { id: true, code: true, name: true },
    });
    const byId = new Map(tenants.map((t) => [t.id, t]));
    return grouped.map((g) => ({
      ...g,
      tenant: byId.get(g.tenantId) ?? { id: g.tenantId, code: '?', name: 'Unknown' },
    }));
  }

  @Patch('ai/budgets/:tenantId')
  async patchAiBudget(
    @CurrentUser() admin: AuthUser,
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Body() body: { dailyCapUsd?: number; monthlyCapUsd?: number; aiEnabled?: boolean },
  ) {
    await this.aiBudget.ensureBudget(tenantId);
    const row = await this.prisma.aiTenantBudget.update({
      where: { tenantId },
      data: {
        ...(body.dailyCapUsd != null ? { dailyCapUsd: body.dailyCapUsd } : {}),
        ...(body.monthlyCapUsd != null ? { monthlyCapUsd: body.monthlyCapUsd } : {}),
        ...(body.aiEnabled != null ? { aiEnabled: body.aiEnabled } : {}),
      },
    });
    await this.audit.append({
      tenantId,
      actorId: admin.sub,
      action: 'AI_BUDGET_UPDATE',
      entityType: 'AiTenantBudget',
      entityId: tenantId,
      afterJson: body,
    });
    return row;
  }

  @Post('ai/resume-tenant/:tenantId')
  async resumeTenantAi(@CurrentUser() admin: AuthUser, @Param('tenantId', ParseUUIDPipe) tenantId: string) {
    await this.aiBudget.ensureBudget(tenantId);
    const row = await this.prisma.aiTenantBudget.update({
      where: { tenantId },
      data: { aiEnabled: true, killSwitchById: null },
    });
    await this.audit.append({
      tenantId,
      actorId: admin.sub,
      action: 'AI_RESUME_TENANT',
      entityType: 'AiTenantBudget',
      entityId: tenantId,
    });
    return row;
  }

  @Post('ai/kill-tenant/:tenantId')
  async killTenantAi(@CurrentUser() admin: AuthUser, @Param('tenantId', ParseUUIDPipe) tenantId: string) {
    await this.aiBudget.ensureBudget(tenantId);
    const row = await this.prisma.aiTenantBudget.update({
      where: { tenantId },
      data: { aiEnabled: false, killSwitchById: admin.sub },
    });
    await this.audit.append({
      tenantId,
      actorId: admin.sub,
      action: 'AI_KILL_SWITCH_TENANT',
      entityType: 'AiTenantBudget',
      entityId: tenantId,
    });
    return row;
  }

  @Post('ai/kill-platform')
  async killPlatformAi(@CurrentUser() admin: AuthUser) {
    const platform = await this.prisma.tenant.findFirstOrThrow({ where: { isPlatform: true } });
    await this.prisma.tenant.update({
      where: { id: platform.id },
      data: { aiGlobalKillSwitch: true },
    });
    await this.audit.append({
      tenantId: platform.id,
      actorId: admin.sub,
      action: 'AI_KILL_SWITCH_PLATFORM',
      entityType: 'Tenant',
      entityId: platform.id,
    });
    return { ok: true };
  }

  @Post('ai/resume-platform')
  async resumePlatformAi(@CurrentUser() admin: AuthUser) {
    const platform = await this.prisma.tenant.findFirstOrThrow({ where: { isPlatform: true } });
    await this.prisma.tenant.update({ where: { id: platform.id }, data: { aiGlobalKillSwitch: false } });
    await this.audit.append({
      tenantId: platform.id,
      actorId: admin.sub,
      action: 'AI_RESUME_PLATFORM',
      entityType: 'Tenant',
      entityId: platform.id,
    });
    return { ok: true };
  }

  /** Read-only, chain-wide view used only inside an approved support session. */
  private supportViewer(admin: AuthUser, tenantId: string): AuthUser {
    return { sub: admin.sub, tenantId, roleCode: 'OWNER', branchIds: [] };
  }
}
