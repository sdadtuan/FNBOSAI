import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { TenantGuard } from '../../../common/guards/tenant.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { Roles } from '../../../common/decorators/roles.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { AuthUser, EMPLOYEE_WRITE_ROLES } from '../../../common/types';
import { EmployeesService } from './employees.service';
import {
  ChangeRoleDto,
  CreateEmployeeDto,
  ResetPinDto,
  UpdateEmployeeDto,
} from './dto';

@Controller('employees')
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
export class EmployeesController {
  constructor(private readonly employees: EmployeesService) {}

  @Get()
  @Roles(...EMPLOYEE_WRITE_ROLES)
  list(@CurrentUser() user: AuthUser) {
    return this.employees.list(user);
  }

  @Get(':id')
  @Roles(...EMPLOYEE_WRITE_ROLES)
  get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.employees.get(user, id);
  }

  @Post()
  @Roles(...EMPLOYEE_WRITE_ROLES)
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateEmployeeDto) {
    return this.employees.create(user, dto);
  }

  @Patch(':id')
  @Roles(...EMPLOYEE_WRITE_ROLES)
  update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateEmployeeDto,
  ) {
    return this.employees.update(user, id, dto);
  }

  @Patch(':id/role')
  @Roles('OWNER', 'CHAIN_MANAGER', 'ACCOUNTANT_HR')
  changeRole(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: ChangeRoleDto,
  ) {
    return this.employees.changeRole(user, id, dto);
  }

  @Post(':id/reset-pin')
  @Roles(...EMPLOYEE_WRITE_ROLES)
  resetPin(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: ResetPinDto,
  ) {
    return this.employees.resetPin(user, id, dto);
  }

  @Post(':id/unlock-pin')
  @Roles(...EMPLOYEE_WRITE_ROLES)
  unlockPin(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.employees.unlockPin(user, id);
  }

  @Delete(':id')
  @Roles(...EMPLOYEE_WRITE_ROLES)
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.employees.remove(user, id);
  }
}
