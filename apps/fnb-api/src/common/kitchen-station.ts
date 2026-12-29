import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

type Db = PrismaService | Prisma.TransactionClient;

/** Map menu-item station to an active station on the order's branch (same code, else default). */
export async function resolveKitchenStationId(
  db: Db,
  tenantId: string,
  branchId: string,
  menuItemStationId: string | null,
): Promise<string | null> {
  let sourceCode: string | null = null;
  if (menuItemStationId) {
    const src = await db.kitchenStation.findFirst({
      where: { id: menuItemStationId, tenantId },
    });
    if (src) {
      if (src.branchId === branchId) return src.id;
      sourceCode = src.code;
    }
  }
  if (sourceCode) {
    const mapped = await db.kitchenStation.findFirst({
      where: { tenantId, branchId, code: sourceCode, isActive: true },
      orderBy: { sortOrder: 'asc' },
    });
    if (mapped) return mapped.id;
  }
  const fallback = await db.kitchenStation.findFirst({
    where: { tenantId, branchId, isActive: true },
    orderBy: [{ isDefault: 'desc' }, { sortOrder: 'asc' }],
  });
  return fallback?.id ?? null;
}

export async function assertStationOnBranch(db: Db, tenantId: string, branchId: string, stationId: string) {
  const row = await db.kitchenStation.findFirst({
    where: { id: stationId, tenantId, branchId, isActive: true },
  });
  if (!row) throw new BadRequestException('Trạm bếp không thuộc chi nhánh của đơn');
  return row;
}