import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { TenantGuard } from '../../../common/guards/tenant.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { Roles } from '../../../common/decorators/roles.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { AuthUser, DEVICE_WRITE_ROLES } from '../../../common/types';
import { PrismaService } from '../../../prisma/prisma.service';
import { assertBranchAccess } from '../../../common/branch-scope';
import { RegisterDeviceDto } from '../orders/dto';
import { AuditService } from '../../core/audit/audit.service';
import { NotFoundException } from '@nestjs/common';
import { EntitlementsService } from '../../saas/entitlements.service';

@Controller('pos/devices')
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
@Roles(...DEVICE_WRITE_ROLES)
export class DevicesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly entitlements: EntitlementsService,
  ) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query('branchId') branchId: string) {
    assertBranchAccess(user, branchId);
    return this.prisma.device.findMany({
      where: { tenantId: user.tenantId, branchId, type: 'POS' },
      orderBy: { createdAt: 'desc' },
      select: { id: true, name: true, branchId: true, isActive: true, createdAt: true, type: true },
    });
  }

  @Post()
  async register(@CurrentUser() user: AuthUser, @Body() dto: RegisterDeviceDto) {
    assertBranchAccess(user, dto.branchId);
    const token = randomBytes(24).toString('hex');
    const device = await this.entitlements.withinLimit(user.tenantId, 'POS_DEVICE', (tx) =>
      tx.device.create({
        data: {
          tenantId: user.tenantId,
          branchId: dto.branchId,
          name: dto.name,
          type: 'POS',
          tokenHash: createHash('sha256').update(token).digest('hex'),
        },
      }),
    );
    await this.audit.append({
      tenantId: user.tenantId,
      branchId: dto.branchId,
      actorId: user.sub,
      action: 'POS_DEVICE_REGISTER',
      entityType: 'Device',
      entityId: device.id,
    });
    return { ...device, deviceId: device.id, token, deviceToken: token };
  }

  @Post(':id/revoke')
  async revoke(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const device = await this.prisma.device.findFirst({
      where: { id, tenantId: user.tenantId, type: 'POS' },
    });
    if (!device) throw new NotFoundException('Không tìm thấy thiết bị');
    assertBranchAccess(user, device.branchId);
    const updated = await this.prisma.device.update({
      where: { id: device.id },
      data: { isActive: false },
    });
    await this.audit.append({
      tenantId: user.tenantId,
      branchId: device.branchId,
      actorId: user.sub,
      action: 'POS_DEVICE_REVOKE',
      entityType: 'Device',
      entityId: device.id,
    });
    return updated;
  }
}
