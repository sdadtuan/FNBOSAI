import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Query, Res, UseGuards } from '@nestjs/common';
import { KpiPeriodType, RoleCode } from '@prisma/client';
import { Response } from 'express';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { TenantGuard } from '../../common/guards/tenant.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AuthUser, REPORT_VIEW_ROLES } from '../../common/types';
import { BusinessService } from './business.service';
import { UpsertKpiTargetDto } from './dto';

const KPI_WRITE_ROLES: RoleCode[] = ['OWNER', 'CHAIN_MANAGER'];

type RangeQuery = { branchId?: string; from?: string; to?: string };

@Controller('business')
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
@Roles(...REPORT_VIEW_ROLES)
export class BusinessController {
  constructor(private readonly business: BusinessService) {}

  @Get('dashboard')
  dashboard(@CurrentUser() user: AuthUser, @Query('branchId') branchId?: string, @Query('date') date?: string) {
    return this.business.ownerDashboard(user, { branchId, date });
  }

  @Get('kpi')
  kpi(
    @CurrentUser() user: AuthUser,
    @Query('branchId') branchId?: string,
    @Query('periodType') periodType?: KpiPeriodType,
    @Query('periodKey') periodKey?: string,
    @Query('asOf') asOf?: string,
  ) {
    return this.business.kpi(user, { branchId, periodType, periodKey, asOf });
  }

  @Get('kpi-targets')
  kpiTargets(@CurrentUser() user: AuthUser, @Query('branchId') branchId?: string, @Query('periodKey') periodKey?: string) {
    return this.business.listKpiTargets(user, { branchId, periodKey });
  }

  @Post('kpi-targets')
  @Roles(...KPI_WRITE_ROLES)
  upsertKpi(@CurrentUser() user: AuthUser, @Body() dto: UpsertKpiTargetDto) {
    return this.business.upsertKpiTarget(user, dto);
  }

  @Delete('kpi-targets/:id')
  @Roles(...KPI_WRITE_ROLES)
  deleteKpi(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.business.deleteKpiTarget(user, id);
  }

  @Get('menu-engineering')
  menuEngineering(@CurrentUser() user: AuthUser, @Query() q: RangeQuery) {
    return this.business.menuEngineering(user, { branchId: q.branchId, from: q.from, to: q.to });
  }

  /** Stores the period's classification; a write, so read-only subscriptions are refused (BR-21). */
  @Post('menu-engineering/snapshot')
  @Roles(...KPI_WRITE_ROLES)
  snapshotMenuEngineering(@CurrentUser() user: AuthUser, @Query() q: RangeQuery) {
    return this.business.menuEngineering(user, { branchId: q.branchId, from: q.from, to: q.to, persist: true });
  }

  @Get('bill-structure')
  billStructure(@CurrentUser() user: AuthUser, @Query() q: RangeQuery) {
    return this.business.billStructure(user, { branchId: q.branchId, from: q.from, to: q.to });
  }

  @Get('staff-performance')
  staff(@CurrentUser() user: AuthUser, @Query() q: RangeQuery) {
    return this.business.staffPerformance(user, { branchId: q.branchId, from: q.from, to: q.to });
  }

  @Get('promotion-effectiveness')
  promotions(@CurrentUser() user: AuthUser, @Query() q: RangeQuery) {
    return this.business.promotionEffectiveness(user, { branchId: q.branchId, from: q.from, to: q.to });
  }

  @Get('export')
  async exportFile(
    @CurrentUser() user: AuthUser,
    @Query('type') type: string,
    @Query('format') format: string,
    @Query() q: RangeQuery & { periodKey?: string; periodType?: KpiPeriodType },
    @Res() res: Response,
  ) {
    const file = await this.business.exportFile(user, type, format || 'csv', {
      branchId: q.branchId,
      from: q.from,
      to: q.to,
      periodKey: q.periodKey,
      periodType: q.periodType,
    });
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.send(file.body);
  }
}
