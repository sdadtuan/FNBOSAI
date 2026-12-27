import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { TenantGuard } from '../../../common/guards/tenant.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { Roles } from '../../../common/decorators/roles.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { AuthUser, POS_SELL_ROLES } from '../../../common/types';
import { PrismaService } from '../../../prisma/prisma.service';
import { assertBranchAccess } from '../../../common/branch-scope';
import { RegisterDeviceDto } from '../orders/dto';

@Controller('pos/devices')
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
@Roles(...POS_SELL_ROLES)
export class DevicesController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query('branchId') branchId: string) {
    assertBranchAccess(user, branchId);
    return this.prisma.device.findMany({
      where: { tenantId: user.tenantId, branchId, isActive: true },
    });
  }

  @Post()
  async register(@CurrentUser() user: AuthUser, @Body() dto: RegisterDeviceDto) {
    assertBranchAccess(user, dto.branchId);
    const token = randomBytes(24).toString('hex');
    const device = await this.prisma.device.create({
      data: {
        tenantId: user.tenantId,
        branchId: dto.branchId,
        name: dto.name,
        type: 'POS',
        tokenHash: createHash('sha256').update(token).digest('hex'),
      },
    });
    return { ...device, token };
  }
}
