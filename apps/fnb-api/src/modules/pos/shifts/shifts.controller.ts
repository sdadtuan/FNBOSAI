import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { TenantGuard } from '../../../common/guards/tenant.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { Roles } from '../../../common/decorators/roles.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { AuthUser, POS_SELL_ROLES, SHIFT_APPROVE_ROLES } from '../../../common/types';
import { ShiftsService } from './shifts.service';
import { AdjustShiftDto, CashMoveDto, CloseShiftDto, OpenShiftDto } from '../orders/dto';

@Controller('pos/shifts')
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
export class ShiftsController {
  constructor(private readonly shifts: ShiftsService) {}

  @Get('current')
  @Roles(...POS_SELL_ROLES)
  current(@CurrentUser() user: AuthUser, @Query('branchId') branchId: string) {
    return this.shifts.current(user, branchId);
  }

  @Post('open')
  @Roles(...POS_SELL_ROLES)
  open(@CurrentUser() user: AuthUser, @Body() dto: OpenShiftDto) {
    return this.shifts.open(user, dto.branchId, dto.openingCash, dto.deviceId);
  }

  @Post(':id/cash')
  @Roles(...POS_SELL_ROLES)
  cash(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: CashMoveDto) {
    return this.shifts.cashMove(user, id, dto.type, dto.amount, dto.reason);
  }

  @Post(':id/close')
  @Roles(...POS_SELL_ROLES)
  close(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: CloseShiftDto) {
    return this.shifts.close(
      user,
      id,
      dto.counts,
      dto.pendingOfflineCount ?? 0,
      dto.managerPin,
    );
  }

  @Post(':id/adjustments')
  @Roles(...SHIFT_APPROVE_ROLES)
  adjust(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: AdjustShiftDto) {
    return this.shifts.adjust(user, id, dto.amount, dto.reason);
  }
}
