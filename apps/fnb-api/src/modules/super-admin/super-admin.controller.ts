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

  /** Read-only, chain-wide view used only inside an approved support session. */
  private supportViewer(admin: AuthUser, tenantId: string): AuthUser {
    return { sub: admin.sub, tenantId, roleCode: 'OWNER', branchIds: [] };
  }
}
