import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../../../common/types';
import { scopedBranchIds } from '../../../common/branch-scope';
import { CreateBranchDto, UpdateBranchDto } from './dto';
import { EntitlementsService } from '../../saas/entitlements.service';

@Injectable()
export class BranchesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly entitlements: EntitlementsService,
  ) {}

  async list(user: AuthUser) {
    const ids = scopedBranchIds(user);
    return this.prisma.branch.findMany({
      where: {
        tenantId: user.tenantId,
        ...(ids ? { id: { in: ids } } : {}),
      },
      orderBy: { name: 'asc' },
    });
  }

  async get(user: AuthUser, id: string) {
    const branch = await this.prisma.branch.findFirst({
      where: { id, tenantId: user.tenantId },
      include: { settings: true },
    });
    if (!branch) throw new NotFoundException('Không tìm thấy chi nhánh');
    const ids = scopedBranchIds(user);
    if (ids && !ids.includes(branch.id)) {
      throw new NotFoundException('Không tìm thấy chi nhánh');
    }
    const setting = branch.settings[0];
    return {
      ...branch,
      settings: undefined,
      posServiceMode: setting?.posServiceMode ?? 'PREPAID',
    };
  }

  async updatePosSettings(user: AuthUser, id: string, posServiceMode: 'PREPAID' | 'POSTPAID') {
    const branch = await this.get(user, id);
    const setting = await this.prisma.branchSetting.upsert({
      where: { tenantId_branchId: { tenantId: user.tenantId, branchId: branch.id } },
      update: { posServiceMode },
      create: { tenantId: user.tenantId, branchId: branch.id, posServiceMode },
    });
    await this.audit.append({
      tenantId: user.tenantId,
      branchId: branch.id,
      actorId: user.sub,
      action: 'BRANCH_POS_MODE',
      entityType: 'Branch',
      entityId: branch.id,
      afterJson: { posServiceMode },
    });
    return setting;
  }

  async create(user: AuthUser, dto: CreateBranchDto) {
    const branch = await this.entitlements.withinLimit(user.tenantId, 'BRANCH', async (tx) => {
      const created = await tx.branch.create({
        data: {
          tenantId: user.tenantId,
          code: dto.code,
          name: dto.name,
          address: dto.address,
          phone: dto.phone,
          taxCode: dto.taxCode,
          timezone: dto.timezone ?? 'Asia/Ho_Chi_Minh',
          businessDayCutoff: dto.businessDayCutoff ?? '00:00',
        },
      });
      await tx.branchSetting.create({ data: { tenantId: user.tenantId, branchId: created.id } });
      return created;
    });
    await this.audit.append({
      tenantId: user.tenantId,
      branchId: branch.id,
      actorId: user.sub,
      action: 'BRANCH_CREATE',
      entityType: 'Branch',
      entityId: branch.id,
      afterJson: branch,
    });
    return branch;
  }

  async update(user: AuthUser, id: string, dto: UpdateBranchDto) {
    const before = await this.get(user, id);
    const reactivating = dto.status === 'ACTIVE' && before.status !== 'ACTIVE';
    const branch = reactivating
      ? await this.entitlements.withinLimit(user.tenantId, 'BRANCH', (tx) =>
          tx.branch.update({ where: { id: before.id }, data: dto }),
        )
      : await this.prisma.branch.update({ where: { id: before.id }, data: dto });
    await this.audit.append({
      tenantId: user.tenantId,
      branchId: branch.id,
      actorId: user.sub,
      action: 'BRANCH_UPDATE',
      entityType: 'Branch',
      entityId: branch.id,
      beforeJson: before,
      afterJson: branch,
    });
    return branch;
  }

  async remove(user: AuthUser, id: string) {
    const before = await this.get(user, id);
    const branch = await this.prisma.branch.update({
      where: { id: before.id },
      data: { status: 'INACTIVE' },
    });
    await this.audit.append({
      tenantId: user.tenantId,
      branchId: branch.id,
      actorId: user.sub,
      action: 'BRANCH_DEACTIVATE',
      entityType: 'Branch',
      entityId: branch.id,
      beforeJson: before,
      afterJson: branch,
    });
    return branch;
  }
}
