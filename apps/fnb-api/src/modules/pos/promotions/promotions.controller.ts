import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { TenantGuard } from '../../../common/guards/tenant.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { Roles } from '../../../common/decorators/roles.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { AuthUser, MENU_WRITE_ROLES, POS_SELL_ROLES } from '../../../common/types';
import { PromotionsService } from './promotions.service';
import { ComboDto, IssueVouchersDto, PromotionDto, UpdateComboDto, UpdatePromotionDto } from './dto';

const PROMO_WRITE_ROLES = MENU_WRITE_ROLES;

@Controller('promotions')
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
@Roles(...PROMO_WRITE_ROLES, 'ACCOUNTANT_HR')
export class PromotionsController {
  constructor(private readonly promotions: PromotionsService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query('active') active?: string) {
    return this.promotions.list(user, { active });
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.promotions.get(user, id);
  }

  @Post()
  @Roles(...PROMO_WRITE_ROLES)
  create(@CurrentUser() user: AuthUser, @Body() dto: PromotionDto) {
    return this.promotions.create(user, dto);
  }

  @Patch(':id')
  @Roles(...PROMO_WRITE_ROLES)
  update(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdatePromotionDto) {
    return this.promotions.update(user, id, dto);
  }

  @Delete(':id')
  @Roles(...PROMO_WRITE_ROLES)
  remove(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.promotions.remove(user, id);
  }
}

@Controller('vouchers')
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
export class VouchersController {
  constructor(private readonly promotions: PromotionsService) {}

  @Get()
  @Roles(...PROMO_WRITE_ROLES, 'ACCOUNTANT_HR')
  list(@CurrentUser() user: AuthUser, @Query('promotionId') promotionId?: string) {
    return this.promotions.listVouchers(user, promotionId);
  }

  /** Cashier-side check before applying a code to a bill. */
  @Get('check')
  @Roles(...POS_SELL_ROLES)
  async check(@CurrentUser() user: AuthUser, @Query('code') code: string) {
    const v = await this.promotions.checkVoucher(user.tenantId, String(code ?? ''));
    return {
      code: v.code,
      promotion: { code: v.promotion.code, name: v.promotion.name, type: v.promotion.type },
      remainingUses: v.maxUses - v.usedCount,
      expiresAt: v.expiresAt,
    };
  }

  @Post('issue')
  @Roles(...PROMO_WRITE_ROLES)
  issue(@CurrentUser() user: AuthUser, @Body() dto: IssueVouchersDto) {
    return this.promotions.issueVouchers(user, dto);
  }

  @Post(':id/deactivate')
  @Roles(...PROMO_WRITE_ROLES)
  deactivate(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.promotions.deactivateVoucher(user, id);
  }
}

@Controller('combos')
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
export class CombosController {
  constructor(private readonly promotions: PromotionsService) {}

  @Get()
  @Roles(...POS_SELL_ROLES, 'BARISTA')
  list(@CurrentUser() user: AuthUser, @Query('branchId') branchId?: string, @Query('active') active?: string) {
    return this.promotions.listCombos(user, { branchId, active });
  }

  @Post()
  @Roles(...PROMO_WRITE_ROLES)
  create(@CurrentUser() user: AuthUser, @Body() dto: ComboDto) {
    return this.promotions.createCombo(user, dto);
  }

  @Patch(':id')
  @Roles(...PROMO_WRITE_ROLES)
  update(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateComboDto) {
    return this.promotions.updateCombo(user, id, dto);
  }
}
