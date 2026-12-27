import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuthUser } from '../../../common/types';
import { assertBranchAccess, scopedBranchIds } from '../../../common/branch-scope';

export type AuditInput = {
  tenantId: string;
  branchId?: string | null;
  actorId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  beforeJson?: Prisma.InputJsonValue | null;
  afterJson?: Prisma.InputJsonValue | null;
  deviceId?: string | null;
  ipAddress?: string | null;
};

const SECRET_KEYS = ['password', 'passwordHash', 'pin', 'pinHash', 'token', 'accessToken', 'refreshToken', 'authorization'];

function scrub(value: Prisma.InputJsonValue | null | undefined): Prisma.InputJsonValue | undefined {
  if (value == null) return undefined;
  return JSON.parse(
    JSON.stringify(value, (key, val) => (SECRET_KEYS.includes(key) ? undefined : val)),
  ) as Prisma.InputJsonValue;
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async append(input: AuditInput) {
    return this.prisma.auditLog.create({
      data: {
        tenantId: input.tenantId,
        branchId: input.branchId ?? null,
        actorId: input.actorId ?? null,
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId ?? null,
        beforeJson: scrub(input.beforeJson),
        afterJson: scrub(input.afterJson),
        deviceId: input.deviceId ?? null,
        ipAddress: input.ipAddress ?? null,
      },
    });
  }

  async list(
    user: AuthUser,
    query: {
      from?: string;
      to?: string;
      branchId?: string;
      actorId?: string;
      action?: string;
      page: number;
      pageSize: number;
    },
  ) {
    if (query.branchId) assertBranchAccess(user, query.branchId);
    const scoped = scopedBranchIds(user);
    const page = Math.max(1, query.page || 1);
    const pageSize = Math.min(100, Math.max(1, query.pageSize || 20));
    const where: Prisma.AuditLogWhereInput = {
      tenantId: user.tenantId,
      ...(query.branchId ? { branchId: query.branchId } : scoped ? { OR: [{ branchId: { in: scoped } }, { branchId: null }] } : {}),
      ...(query.actorId ? { actorId: query.actorId } : {}),
      ...(query.action ? { action: query.action } : {}),
      ...(query.from || query.to
        ? {
            createdAt: {
              ...(query.from ? { gte: new Date(`${query.from}T00:00:00.000Z`) } : {}),
              ...(query.to ? { lte: new Date(`${query.to}T23:59:59.999Z`) } : {}),
            },
          }
        : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.auditLog.count({ where }),
      this.prisma.auditLog.findMany({
        where,
        include: { actor: { select: { id: true, fullName: true, roleCode: true } }, branch: { select: { id: true, name: true } } },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return { page, pageSize, total, rows };
  }
}
