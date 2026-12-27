import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { TenantGuard } from '../../common/guards/tenant.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AuthUser, HRM_APPROVE_ROLES, HRM_MANAGE_ROLES, SALARY_VIEW_ROLES } from '../../common/types';
import { HrmService } from './hrm.service';
import {
  AdjustmentRequestDto,
  AdvanceDto,
  ClockDto,
  PayRuleDto,
  PayrollAdjustDto,
  PayrollComputeDto,
  PayrollPatchDto,
  ProfileDto,
  ShiftTemplateDto,
  TimesheetGenerateDto,
  TimesheetPatchDto,
} from './dto';

@Controller('hrm')
export class HrmController {
  constructor(private readonly hrm: HrmService) {}

  @Post('attendance/clock')
  clock(@Body() dto: ClockDto) {
    return this.hrm.clock(dto);
  }

  @Post('profiles')
  @UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
  @Roles(...SALARY_VIEW_ROLES)
  saveProfile(@CurrentUser() user: AuthUser, @Body() dto: ProfileDto) {
    return this.hrm.upsertProfile(user, dto);
  }

  @Get('profiles')
  @UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
  @Roles(...HRM_MANAGE_ROLES)
  listProfiles(@CurrentUser() user: AuthUser) {
    return this.hrm.listProfiles(user);
  }

  @Post('profiles/:employeeId/qr')
  @UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
  @Roles(...SALARY_VIEW_ROLES)
  issueQr(@CurrentUser() user: AuthUser, @Param('employeeId') employeeId: string) {
    return this.hrm.issueQr(user, employeeId);
  }

  @Get('profiles/:employeeId')
  @UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
  @Roles(...SALARY_VIEW_ROLES)
  getProfile(@CurrentUser() user: AuthUser, @Param('employeeId') employeeId: string) {
    return this.hrm.getProfile(user, employeeId);
  }

  @Post('shift-templates')
  @UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
  @Roles(...HRM_MANAGE_ROLES)
  createTemplate(@CurrentUser() user: AuthUser, @Body() dto: ShiftTemplateDto) {
    return this.hrm.createShiftTemplate(user, dto);
  }

  @Get('shift-templates')
  @UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
  @Roles(...HRM_MANAGE_ROLES)
  templates(@CurrentUser() user: AuthUser, @Query('branchId') branchId?: string) {
    return this.hrm.listShiftTemplates(user, branchId);
  }

  @Post('rosters')
  @UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
  @Roles(...HRM_MANAGE_ROLES)
  assign(@CurrentUser() user: AuthUser, @Body() dto: Parameters<HrmService['assignRoster']>[1]) {
    return this.hrm.assignRoster(user, dto);
  }

  @Get('rosters')
  @UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
  @Roles(...HRM_MANAGE_ROLES)
  roster(
    @CurrentUser() user: AuthUser,
    @Query('branchId') branchId: string,
    @Query('from') from: string,
    @Query('to') to: string,
  ) {
    return this.hrm.listRoster(user, branchId, from, to);
  }

  @Post('rosters/copy-week')
  @UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
  @Roles(...HRM_MANAGE_ROLES)
  copyWeek(@CurrentUser() user: AuthUser, @Body() dto: { branchId: string; fromWeekStart: string; toWeekStart: string }) {
    return this.hrm.copyRosterWeek(user, dto);
  }

  @Post('rosters/swap')
  @UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
  @Roles(...HRM_MANAGE_ROLES)
  swap(@CurrentUser() user: AuthUser, @Body() dto: { assignmentId: string; withAssignmentId: string }) {
    return this.hrm.swapRoster(user, dto);
  }

  @Post('pay-rules')
  @UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
  @Roles(...SALARY_VIEW_ROLES)
  saveRule(@CurrentUser() user: AuthUser, @Body() dto: PayRuleDto) {
    return this.hrm.savePayRule(user, dto);
  }

  @Get('pay-rules')
  @UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
  @Roles(...SALARY_VIEW_ROLES)
  rule(@CurrentUser() user: AuthUser) {
    return this.hrm.getPayRule(user);
  }

  @Get('attendance')
  @UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
  @Roles(...HRM_MANAGE_ROLES)
  attendance(
    @CurrentUser() user: AuthUser,
    @Query('branchId') branchId: string,
    @Query('from') from: string,
    @Query('to') to: string,
  ) {
    return this.hrm.listAttendance(user, branchId, from, to);
  }

  @Get('attendance/adjustments')
  @UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
  @Roles(...HRM_MANAGE_ROLES)
  listAdj(@CurrentUser() user: AuthUser) {
    return this.hrm.listAdjustments(user);
  }

  @Post('attendance/adjustments')
  @UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
  requestAdj(@CurrentUser() user: AuthUser, @Body() dto: AdjustmentRequestDto) {
    return this.hrm.requestAdjustment(user, dto);
  }

  @Post('attendance/adjustments/:id/approve')
  @UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
  @Roles(...HRM_APPROVE_ROLES)
  approveAdj(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.hrm.approveAdjustment(user, id);
  }

  @Post('timesheets/generate')
  @UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
  @Roles(...HRM_MANAGE_ROLES)
  generate(@CurrentUser() user: AuthUser, @Body() dto: TimesheetGenerateDto) {
    return this.hrm.generateTimesheet(user, dto);
  }

  @Get('timesheets')
  @UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
  @Roles(...HRM_MANAGE_ROLES)
  timesheets(@CurrentUser() user: AuthUser, @Query('branchId') branchId?: string, @Query('period') period?: string) {
    return this.hrm.listTimesheets(user, branchId, period);
  }

  @Post('timesheets/:id/approve')
  @UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
  @Roles(...HRM_APPROVE_ROLES)
  approveSheet(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.hrm.approveTimesheet(user, id);
  }

  @Patch('timesheets/:id')
  @UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
  @Roles(...HRM_MANAGE_ROLES)
  patchSheet(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: TimesheetPatchDto) {
    return this.hrm.updateTimesheet(user, id, dto);
  }

  @Post('advances')
  @UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
  @Roles(...SALARY_VIEW_ROLES)
  advance(@CurrentUser() user: AuthUser, @Body() dto: AdvanceDto) {
    return this.hrm.createAdvance(user, dto);
  }

  @Post('payroll/compute')
  @UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
  @Roles(...SALARY_VIEW_ROLES)
  compute(@CurrentUser() user: AuthUser, @Body() dto: PayrollComputeDto) {
    return this.hrm.computePayroll(user, dto);
  }

  @Get('payslips/me')
  @UseGuards(JwtAuthGuard, TenantGuard)
  myPayslip(@CurrentUser() user: AuthUser, @Query('period') period?: string) {
    return this.hrm.myPayslip(user, period);
  }

  @Get('payroll')
  @UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
  @Roles(...SALARY_VIEW_ROLES)
  payroll(@CurrentUser() user: AuthUser, @Query('branchId') branchId?: string, @Query('period') period?: string) {
    return this.hrm.listPayroll(user, branchId, period);
  }

  @Get('payroll/:id/payslips')
  @UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
  @Roles(...SALARY_VIEW_ROLES)
  payslips(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.hrm.payslips(user, id);
  }

  @Post('payroll/:id/submit')
  @UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
  @Roles(...SALARY_VIEW_ROLES)
  submit(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.hrm.submitPayroll(user, id);
  }

  @Post('payroll/:id/draft')
  @UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
  @Roles(...SALARY_VIEW_ROLES)
  draft(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.hrm.returnPayrollDraft(user, id);
  }

  @Post('payroll/:id/lock')
  @UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
  @Roles('OWNER')
  lock(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.hrm.lockPayroll(user, id);
  }

  @Post('payroll/:id/pay')
  @UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
  @Roles(...SALARY_VIEW_ROLES)
  payPayroll(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: { cashAccountType?: 'CASH' | 'BANK' | 'QR' },
  ) {
    return this.hrm.payPayroll(user, id, dto.cashAccountType ?? 'BANK');
  }

  @Patch('payroll/:id')
  @UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
  @Roles(...SALARY_VIEW_ROLES)
  patchPayroll(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: PayrollPatchDto) {
    return this.hrm.updatePayroll(user, id, dto);
  }

  @Post('payroll/adjustments')
  @UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
  @Roles(...SALARY_VIEW_ROLES)
  adjust(@CurrentUser() user: AuthUser, @Body() dto: PayrollAdjustDto) {
    return this.hrm.adjustPayroll(user, dto);
  }

  @Get('labor-cost')
  @UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
  @Roles(...HRM_MANAGE_ROLES)
  labor(
    @CurrentUser() user: AuthUser,
    @Query('branchId') branchId: string,
    @Query('from') from: string,
    @Query('to') to: string,
  ) {
    return this.hrm.laborCost(user, branchId, from, to);
  }

  @Get('kpi')
  @UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
  @Roles(...HRM_MANAGE_ROLES)
  kpi(
    @CurrentUser() user: AuthUser,
    @Query('branchId') branchId: string,
    @Query('from') from: string,
    @Query('to') to: string,
  ) {
    return this.hrm.kpi(user, branchId, from, to);
  }
}
