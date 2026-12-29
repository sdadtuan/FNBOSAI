import { Controller, Get, Query, Res, UseGuards } from '@nestjs/common';
import { Response } from 'express';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { TenantGuard } from '../../common/guards/tenant.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AuthUser, REPORT_VIEW_ROLES } from '../../common/types';
import { ReportsService } from './reports.service';

@Controller('reports')
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
@Roles(...REPORT_VIEW_ROLES)
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('revenue')
  revenue(
    @CurrentUser() user: AuthUser,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('branchId') branchId?: string,
    @Query('groupBy') groupBy?: 'hour' | 'day' | 'shift' | 'channel' | 'branch',
  ) {
    return this.reports.revenue(user, { from, to, branchId, groupBy });
  }

  @Get('items')
  items(
    @CurrentUser() user: AuthUser,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('branchId') branchId?: string,
  ) {
    return this.reports.items(user, { from, to, branchId });
  }

  @Get('inventory')
  inventory(
    @CurrentUser() user: AuthUser,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('branchId') branchId?: string,
  ) {
    return this.reports.inventory(user, { from, to, branchId });
  }

  @Get('kitchen')
  kitchen(
    @CurrentUser() user: AuthUser,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('branchId') branchId?: string,
  ) {
    return this.reports.kitchenSpeed(user, { from, to, branchId });
  }

  @Get('cash')
  cash(
    @CurrentUser() user: AuthUser,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('branchId') branchId?: string,
  ) {
    return this.reports.cash(user, { from, to, branchId });
  }

  @Get('dashboard')
  dashboard(
    @CurrentUser() user: AuthUser,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('branchId') branchId?: string,
  ) {
    return this.reports.dashboard(user, { from, to, branchId });
  }

  @Get('export')
  async exportFile(
    @CurrentUser() user: AuthUser,
    @Res() res: Response,
    @Query('type') type: 'revenue' | 'items' | 'inventory' | 'cash',
    @Query('format') format: 'csv' | 'excel',
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('branchId') branchId?: string,
  ) {
    const file = await this.reports.exportFile(user, type || 'revenue', format || 'csv', {
      from,
      to,
      branchId,
    });
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.send(file.body);
  }
}
