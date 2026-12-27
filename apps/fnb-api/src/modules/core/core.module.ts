import { Module } from '@nestjs/common';
import { AuthModule } from './auth/auth.module';
import { BranchesService } from './branches/branches.service';
import { BranchesController } from './branches/branches.controller';
import { EmployeesService } from './employees/employees.service';
import { EmployeesController } from './employees/employees.controller';

@Module({
  imports: [AuthModule],
  controllers: [BranchesController, EmployeesController],
  providers: [BranchesService, EmployeesService],
})
export class CoreModule {}
