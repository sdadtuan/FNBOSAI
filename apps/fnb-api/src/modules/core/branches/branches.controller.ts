import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { TenantGuard } from '../../../common/guards/tenant.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { Roles } from '../../../common/decorators/roles.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { AuthUser, BRANCH_WRITE_ROLES } from '../../../common/types';
import { BranchesService } from './branches.service';
import { CreateBranchDto, UpdateBranchDto } from './dto';

@Controller('branches')
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
export class BranchesController {
  constructor(private readonly branches: BranchesService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.branches.list(user);
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.branches.get(user, id);
  }

  @Post()
  @Roles(...BRANCH_WRITE_ROLES)
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateBranchDto) {
    return this.branches.create(user, dto);
  }

  @Patch(':id/pos-settings')
  @Roles(...BRANCH_WRITE_ROLES)
  posSettings(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: { posServiceMode: 'PREPAID' | 'POSTPAID' },
  ) {
    return this.branches.updatePosSettings(user, id, body.posServiceMode);
  }

  @Patch(':id')
  @Roles(...BRANCH_WRITE_ROLES)
  update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateBranchDto,
  ) {
    return this.branches.update(user, id, dto);
  }

  @Delete(':id')
  @Roles(...BRANCH_WRITE_ROLES)
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.branches.remove(user, id);
  }
}
