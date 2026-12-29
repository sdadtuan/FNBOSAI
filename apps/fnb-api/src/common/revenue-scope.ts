import { Prisma } from '@prisma/client';

/** Split-bill child orders carry parentOrderId + splitShareAmount; exclude from revenue rollups. */
export function isSplitBillChild(order: {
  parentOrderId: string | null;
  splitShareAmount: Prisma.Decimal | null;
}) {
  return Boolean(order.parentOrderId && order.splitShareAmount != null);
}

export const excludeSplitBillChildrenWhere: Prisma.OrderWhereInput = {
  OR: [{ splitShareAmount: null }, { parentOrderId: null }],
};