import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Res, UseGuards } from '@nestjs/common';
import { Response } from 'express';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { TenantGuard } from '../../common/guards/tenant.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AuthUser, CHAIN_PNL_ROLES, FINANCE_VIEW_ROLES, FINANCE_WRITE_ROLES } from '../../common/types';
import { FinanceService } from './finance.service';
import { CashbookCreateDto, DepositDto, PeriodDto, ReverseCashbookDto } from './dto';

@Controller('finance')
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
@Roles(...FINANCE_VIEW_ROLES)
export class FinanceController {
  constructor(private readonly finance: FinanceService) {}

  @Get('categories')
  categories(@CurrentUser() user: AuthUser) {
    return this.finance.listCategories(user);
  }

  @Post('categories')
  @Roles(...FINANCE_WRITE_ROLES)
  createCategory(@CurrentUser() user: AuthUser, @Body() dto: { name: string; type: 'INCOME' | 'EXPENSE'; pnlLine: 'OTHER' | 'COGS' | 'LABOR' | 'OPEX' }) {
    return this.finance.createCategory(user, dto);
  }

  @Patch('categories/:id')
  @Roles(...FINANCE_WRITE_ROLES)
  updateCategory(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: { name?: string; isActive?: boolean }) {
    return this.finance.updateCategory(user, id, dto);
  }

  @Delete('categories/:id')
  @Roles(...FINANCE_WRITE_ROLES)
  deleteCategory(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.finance.deleteCategory(user, id);
  }

  @Get('cashbook')
  cashbook(
    @CurrentUser() user: AuthUser,
    @Query('branchId') branchId?: string,
    @Query('period') period?: string,
    @Query('source') source?: string,
  ) {
    return this.finance.listCashbook(user, { branchId, period, source });
  }

  @Post('cashbook')
  @Roles(...FINANCE_WRITE_ROLES)
  createCashbook(@CurrentUser() user: AuthUser, @Body() dto: CashbookCreateDto) {
    return this.finance.createCashbook(user, dto);
  }

  @Patch('cashbook/:id')
  @Roles(...FINANCE_WRITE_ROLES)
  updateCashbook(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: { amount?: number; note?: string }) {
    return this.finance.updateCashbook(user, id, dto);
  }

  @Post('cashbook/:id/approve')
  @Roles(...FINANCE_WRITE_ROLES)
  approveCashbook(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.finance.approveCashbook(user, id);
  }

  @Post('cashbook/:id/reverse')
  @Roles(...FINANCE_WRITE_ROLES)
  reverseCashbook(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: ReverseCashbookDto) {
    return this.finance.reverseCashbook(user, id, dto.reason, dto.occurredAt);
  }

  @Get('cash-accounts')
  cashAccounts(@CurrentUser() user: AuthUser, @Query('branchId') branchId?: string) {
    return this.finance.listCashAccounts(user, branchId);
  }

  @Post('cash-accounts/deposit')
  @Roles(...FINANCE_WRITE_ROLES)
  deposit(@CurrentUser() user: AuthUser, @Body() dto: DepositDto) {
    return this.finance.depositCash(user, dto);
  }

  @Get('fixed-costs')
  fixedCosts(@CurrentUser() user: AuthUser) {
    return this.finance.listFixedCosts(user);
  }

  @Post('fixed-costs')
  @Roles(...FINANCE_WRITE_ROLES)
  createFixedCost(@CurrentUser() user: AuthUser, @Body() dto: Parameters<FinanceService['createFixedCost']>[1]) {
    return this.finance.createFixedCost(user, dto);
  }

  @Post('fixed-costs/generate')
  @Roles(...FINANCE_WRITE_ROLES)
  generate(@CurrentUser() user: AuthUser, @Body() dto: { period: string }) {
    return this.finance.generateFixedCosts(user, dto.period);
  }

  @Get('suppliers')
  suppliers(@CurrentUser() user: AuthUser) {
    return this.finance.listSuppliers(user);
  }

  @Post('suppliers')
  @Roles(...FINANCE_WRITE_ROLES)
  createSupplier(@CurrentUser() user: AuthUser, @Body() dto: { name: string; phone?: string }) {
    return this.finance.createSupplier(user, dto);
  }

  @Get('payables')
  payables(@CurrentUser() user: AuthUser) {
    return this.finance.listPayables(user);
  }

  @Get('payables/unposted')
  unposted(@CurrentUser() user: AuthUser) {
    return this.finance.listUnpostedPayablePayments(user);
  }

  @Post('payables/:id/pay')
  @Roles(...FINANCE_WRITE_ROLES)
  payPayable(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: { amount: number; cashAccountType?: 'CASH' | 'BANK' | 'QR'; idempotencyKey?: string; occurredAt?: string },
  ) {
    return this.finance.payPayable(user, id, dto);
  }

  @Post('payables/:id/payments/:paymentId/reverse')
  @Roles(...FINANCE_WRITE_ROLES)
  reversePay(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('paymentId') paymentId: string,
    @Body() dto: { reason: string },
  ) {
    return this.finance.reversePayablePayment(user, id, paymentId, dto.reason);
  }

  @Get('cash-flow')
  cashFlow(
    @CurrentUser() user: AuthUser,
    @Query('branchId') branchId: string | undefined,
    @Query('from') from: string,
    @Query('to') to: string,
  ) {
    return this.finance.cashFlow(user, branchId, from, to);
  }

  @Get('pnl')
  pnl(
    @CurrentUser() user: AuthUser,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('branchId') branchId?: string,
  ) {
    if (!branchId) return this.finance.chainPnl(user, from, to);
    return this.finance.branchPnl(user, branchId, from, to);
  }

  @Get('pnl/chain')
  @Roles(...CHAIN_PNL_ROLES)
  chain(@CurrentUser() user: AuthUser, @Query('from') from: string, @Query('to') to: string) {
    return this.finance.chainPnl(user, from, to);
  }

  @Get('periods')
  periods(@CurrentUser() user: AuthUser) {
    return this.finance.listPeriods(user);
  }

  @Post('periods/lock')
  @Roles('OWNER', 'CHAIN_MANAGER', 'ACCOUNTANT_HR')
  lock(@CurrentUser() user: AuthUser, @Body() dto: { period: string }) {
    return this.finance.lockPeriod(user, dto.period);
  }

  @Post('periods/unlock')
  unlock(@CurrentUser() user: AuthUser, @Body() dto: { period: string }) {
    return this.finance.unlockPeriod(user, dto.period);
  }

  @Get('export')
  async exportFile(
    @CurrentUser() user: AuthUser,
    @Query('type') type: string,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('format') format: 'csv' | 'excel' = 'excel',
    @Query('branchId') branchId: string | undefined,
    @Res() res: Response,
  ) {
    const file = await this.finance.exportFile(user, type || 'cashbook', from, to, format, branchId);
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.send(file.body);
  }
}
