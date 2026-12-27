import { Prisma } from '@prisma/client';

export const PAYMENT_PAID_HOOK = 'PAYMENT_PAID_HOOK';

export type PaymentPaidContext = {
  tenantId: string;
  branchId: string;
  orderId: string;
  shiftId: string;
  offline?: boolean;
};

export interface PaymentPaidHook {
  onPaidInTransaction(
    tx: Prisma.TransactionClient,
    ctx: PaymentPaidContext,
  ): Promise<void>;
}

export class NoopPaymentPaidHook implements PaymentPaidHook {
  async onPaidInTransaction(): Promise<void> {
    // Bước 3 sẽ trừ kho BOM tại đây, cùng transaction với thanh toán.
  }
}
