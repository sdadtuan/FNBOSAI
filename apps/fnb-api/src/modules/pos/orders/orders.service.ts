import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import {
  AuthUser,
  CASHIER_DISCOUNT_LIMIT_PCT,
  SHIFT_APPROVE_ROLES,
} from '../../../common/types';
import { assertBranchAccess } from '../../../common/branch-scope';
import { serializeDecimals, toDecimal, toNumber } from '../../../common/money';
import { PricingService, LineInput } from '../pricing/pricing.service';
import { ShiftsService } from '../shifts/shifts.service';
import { PrintService } from '../print/print.service';
import { InventoryService } from '../../inventory/inventory.service';
import { COST_VIEW_ROLES } from '../../../common/types';
import { PAYMENT_PAID_HOOK, PaymentPaidHook } from '../payments/payment-hook';
import {
  CreateOrderDto,
  DiscountDto,
  PayOrderDto,
  PaymentLineDto,
  SyncOrderDto,
  UpdateOrderDto,
  VoidOrderDto,
} from './dto';

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly pricing: PricingService,
    private readonly shifts: ShiftsService,
    private readonly print: PrintService,
    @Inject(PAYMENT_PAID_HOOK) private readonly paidHook: PaymentPaidHook,
    private readonly inventory: InventoryService,
  ) {}

  private include = {
    lines: { include: { options: true } },
    payments: true,
    voids: true,
    mismatches: true,
  } as const;

  async get(user: AuthUser, id: string) {
    const order = await this.prisma.order.findFirst({
      where: { id, tenantId: user.tenantId },
      include: this.include,
    });
    if (!order) throw new NotFoundException('Không tìm thấy đơn');
    assertBranchAccess(user, order.branchId);
    if (!COST_VIEW_ROLES.includes(user.roleCode)) {
      return {
        ...order,
        lines: order.lines.map((l) => ({ ...l, costTotal: undefined, bomSnapshot: undefined })),
      };
    }
    return order;
  }

  async setPrep(user: AuthUser, orderId: string, lineId: string, prepStatus: 'QUEUED' | 'IN_PROGRESS' | 'DONE') {
    const order = await this.get(user, orderId);
    const line = await this.prisma.orderLine.findFirst({
      where: { id: lineId, orderId, tenantId: user.tenantId },
    });
    if (!line) throw new NotFoundException('Không tìm thấy dòng món');
    await this.prisma.orderLine.update({ where: { id: lineId }, data: { prepStatus } });
    return this.get(user, order.id);
  }

  async list(user: AuthUser, branchId: string, q?: string, status?: string) {
    assertBranchAccess(user, branchId);
    return this.prisma.order.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        ...(status ? { status: status as never } : {}),
        ...(q
          ? {
              OR: [
                { orderNo: { contains: q, mode: 'insensitive' } },
                { clientOrderId: { contains: q, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      include: this.include,
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }

  async create(user: AuthUser, dto: CreateOrderDto) {
    assertBranchAccess(user, dto.branchId);
    const existing = await this.prisma.order.findFirst({
      where: {
        tenantId: user.tenantId,
        OR: [{ idempotencyKey: dto.idempotencyKey }, { clientOrderId: dto.clientOrderId }],
      },
      include: this.include,
    });
    if (existing) return existing;

    const shift = await this.shifts.requireOpenShift(user.tenantId, dto.branchId);
    const orderNo = await this.nextOrderNo(user.tenantId, dto.branchId);
    const order = await this.prisma.order.create({
      data: {
        tenantId: user.tenantId,
        branchId: dto.branchId,
        shiftId: shift.id,
        orderNo,
        clientOrderId: dto.clientOrderId,
        idempotencyKey: dto.idempotencyKey,
        orderType: dto.orderType,
        createdById: user.sub,
      },
    });
    if (dto.lines?.length) {
      for (const line of dto.lines) {
        await this.addLine(user, order.id, line);
      }
    }
    return this.get(user, order.id);
  }

  async update(user: AuthUser, id: string, dto: UpdateOrderDto) {
    const order = await this.requireMutable(user, id);
    await this.prisma.order.update({
      where: { id: order.id },
      data: { orderType: dto.orderType },
    });
    return this.get(user, id);
  }

  async addLine(user: AuthUser, orderId: string, input: LineInput) {
    const order = await this.requireMutable(user, orderId);
    const quoted = await this.pricing.quoteLine(user.tenantId, order.branchId, input);
    await this.prisma.orderLine.create({
      data: {
        tenantId: user.tenantId,
        orderId,
        menuItemId: quoted.menuItemId,
        variantId: quoted.variantId,
        itemName: quoted.itemName,
        variantName: quoted.variantName,
        qty: quoted.qty,
        unitPrice: toDecimal(quoted.unitPrice),
        lineTotal: toDecimal(quoted.lineTotal),
        note: quoted.note,
        options: {
          create: quoted.options.map((o) => ({
            tenantId: user.tenantId,
            optionId: o.optionId,
            groupName: o.groupName,
            nameSnapshot: o.nameSnapshot,
            priceDelta: toDecimal(o.priceDelta),
          })),
        },
      },
    });
    await this.recalc(user.tenantId, orderId);
    return this.get(user, orderId);
  }

  async updateLine(user: AuthUser, orderId: string, lineId: string, input: LineInput) {
    await this.requireMutable(user, orderId);
    const line = await this.prisma.orderLine.findFirst({
      where: { id: lineId, orderId, tenantId: user.tenantId },
    });
    if (!line) throw new NotFoundException('Không tìm thấy dòng món');
    await this.prisma.orderLineOption.deleteMany({
      where: { tenantId: user.tenantId, orderLineId: lineId },
    });
    await this.prisma.orderLine.delete({ where: { id: lineId } });
    return this.addLine(user, orderId, input);
  }

  async removeLine(user: AuthUser, orderId: string, lineId: string) {
    await this.requireMutable(user, orderId);
    const line = await this.prisma.orderLine.findFirst({
      where: { id: lineId, orderId, tenantId: user.tenantId },
    });
    if (!line) throw new NotFoundException('Không tìm thấy dòng món');
    await this.prisma.orderLine.delete({ where: { id: lineId } });
    await this.recalc(user.tenantId, orderId);
    return this.get(user, orderId);
  }

  async hold(user: AuthUser, id: string) {
    const order = await this.requireMutable(user, id);
    await this.prisma.order.update({ where: { id: order.id }, data: { status: 'HELD' } });
    return this.get(user, id);
  }

  async recall(user: AuthUser, id: string) {
    const order = await this.get(user, id);
    if (order.status !== 'HELD') throw new BadRequestException('Đơn không ở trạng thái treo');
    await this.shifts.requireOpenShift(user.tenantId, order.branchId);
    await this.prisma.order.update({ where: { id }, data: { status: 'OPEN' } });
    return this.get(user, id);
  }

  async discount(user: AuthUser, id: string, dto: DiscountDto) {
    const order = await this.requireMutable(user, id);
    const subtotal = toNumber(order.subtotal);
    let amount = dto.amount ?? 0;
    if (dto.percent != null) amount = Math.round((subtotal * dto.percent) / 100);
    if (amount < 0 || amount > subtotal) {
      throw new BadRequestException('Số tiền giảm giá không hợp lệ');
    }
    const pct = subtotal ? (amount / subtotal) * 100 : 0;
    let approvedBy: string | null = null;
    const overLimit =
      user.roleCode === 'CASHIER' && pct > CASHIER_DISCOUNT_LIMIT_PCT;
    if (overLimit) {
      if (!dto.managerPin) {
        throw new ForbiddenException('Giảm giá vượt hạn mức, cần quản lý duyệt');
      }
      const manager = await this.shifts.verifyManagerPin(
        user.tenantId,
        order.branchId,
        dto.managerPin,
      );
      approvedBy = manager.id;
    } else if (SHIFT_APPROVE_ROLES.includes(user.roleCode)) {
      approvedBy = user.sub;
    }
    await this.prisma.order.update({
      where: { id },
      data: {
        discountTotal: toDecimal(amount),
        discountReason: dto.reason,
        discountApprovedBy: approvedBy,
      },
    });
    await this.recalc(user.tenantId, id);
    await this.audit.append({
      tenantId: user.tenantId,
      branchId: order.branchId,
      actorId: user.sub,
      action: 'ORDER_DISCOUNT',
      entityType: 'Order',
      entityId: id,
      afterJson: { amount, reason: dto.reason, approvedBy },
    });
    return this.get(user, id);
  }

  async pay(user: AuthUser, id: string, dto: PayOrderDto) {
    const requestHash = createHash('sha256').update(JSON.stringify(dto)).digest('hex');
    const cached = await this.prisma.idempotencyKey.findFirst({
      where: { tenantId: user.tenantId, key: dto.idempotencyKey },
    });
    if (cached) return cached.responseJson;

    const order = await this.get(user, id);
    if (order.status === 'PAID') {
      return order;
    }
    if (order.status !== 'OPEN') {
      throw new BadRequestException('Chỉ thanh toán đơn đang mở');
    }
    await this.shifts.requireOpenShift(user.tenantId, order.branchId);
    await this.recalc(user.tenantId, id);
    const fresh = await this.get(user, id);
    if (!fresh.lines.length) throw new BadRequestException('Đơn chưa có món');

    const grandTotal = toNumber(fresh.grandTotal);
    this.assertPayments(dto.payments, grandTotal, Boolean(dto.offline));

    const mismatch =
      dto.clientGrandTotal != null && Math.round(dto.clientGrandTotal) !== grandTotal;

    const paid = await this.prisma.$transaction(async (tx) => {
      const again = await tx.idempotencyKey.findFirst({
        where: { tenantId: user.tenantId, key: dto.idempotencyKey },
      });
      if (again) return again.responseJson;

      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${id} AND tenant_id = ${user.tenantId} FOR UPDATE`;
      const locked = await tx.order.findFirst({
        where: { id, tenantId: user.tenantId },
      });
      if (!locked) throw new NotFoundException('Không tìm thấy đơn');
      if (locked.status === 'PAID') {
        return this.get(user, id);
      }

      for (const p of dto.payments) {
        const change =
          p.method === 'CASH' ? Math.max(0, (p.tendered ?? p.amount) - p.amount) : 0;
        await tx.payment.create({
          data: {
            tenantId: user.tenantId,
            branchId: locked.branchId,
            orderId: locked.id,
            shiftId: locked.shiftId,
            method: p.method,
            amount: toDecimal(p.amount),
            changeAmount: toDecimal(change),
            referenceNo: p.referenceNo,
            status: 'PAID',
          },
        });
      }

      await tx.order.update({
        where: { id: locked.id },
        data: { status: 'PAID', paidAt: new Date() },
      });

      await this.paidHook.onPaidInTransaction(tx, {
        tenantId: user.tenantId,
        branchId: locked.branchId,
        orderId: locked.id,
        shiftId: locked.shiftId,
        offline: Boolean(dto.offline),
      });

      if (mismatch) {
        await tx.offlinePriceMismatch.create({
          data: {
            tenantId: user.tenantId,
            orderId: locked.id,
            detailJson: {
              clientGrandTotal: dto.clientGrandTotal,
              serverGrandTotal: grandTotal,
            },
          },
        });
      }

      const result = await tx.order.findFirst({
        where: { id: locked.id, tenantId: user.tenantId },
        include: this.include,
      });
      await tx.idempotencyKey.create({
        data: {
          tenantId: user.tenantId,
          key: dto.idempotencyKey,
          requestHash,
          responseJson: serializeDecimals(result) as Prisma.InputJsonValue,
          expiresAt: new Date(Date.now() + 7 * 24 * 3600 * 1000),
        },
      });
      return result;
    });

    await this.print.enqueueForPaidOrder(id, user.tenantId);
    await this.audit.append({
      tenantId: user.tenantId,
      branchId: order.branchId,
      actorId: user.sub,
      action: 'ORDER_PAID',
      entityType: 'Order',
      entityId: id,
      afterJson: { grandTotal, mismatch },
    });
    return paid;
  }

  async sync(user: AuthUser, dto: SyncOrderDto) {
    const existing = await this.prisma.order.findFirst({
      where: {
        tenantId: user.tenantId,
        OR: [{ idempotencyKey: dto.idempotencyKey }, { clientOrderId: dto.clientOrderId }],
      },
      include: this.include,
    });
    if (existing?.status === 'PAID') return existing;

    const created =
      existing ??
      (await this.create(user, {
        branchId: dto.branchId,
        orderType: dto.orderType,
        clientOrderId: dto.clientOrderId,
        idempotencyKey: dto.idempotencyKey,
        lines: dto.lines,
      }));

    return this.pay(user, created.id, {
      idempotencyKey: dto.idempotencyKey,
      payments: dto.payments,
      clientGrandTotal: dto.clientGrandTotal,
      offline: true,
    });
  }

  async voidOrRefund(user: AuthUser, id: string, dto: VoidOrderDto) {
    if (!dto.reasonText?.trim()) {
      throw new BadRequestException('Huỷ/hoàn bill bắt buộc có lý do');
    }
    if (!dto.managerPin) {
      throw new BadRequestException('Huỷ/hoàn bill bắt buộc PIN quản lý');
    }
    const order = await this.get(user, id);
    if (order.status !== 'PAID') {
      throw new BadRequestException('Chỉ huỷ/hoàn bill đã thanh toán');
    }
    const manager = await this.shifts.verifyManagerPin(
      user.tenantId,
      order.branchId,
      dto.managerPin,
    );
    const nextStatus = dto.type === 'REFUND' ? 'REFUNDED' : 'VOIDED';
    await this.prisma.$transaction(async (tx) => {
      const already = await tx.orderVoidRefund.findFirst({
        where: { tenantId: user.tenantId, orderId: id },
      });
      if (already) return;
      await tx.orderVoidRefund.create({
        data: {
          tenantId: user.tenantId,
          orderId: id,
          type: dto.type,
          reasonText: dto.reasonText,
          amount: order.grandTotal,
          requestedBy: user.sub,
          approvedBy: manager.id,
        },
      });
      await tx.order.update({
        where: { id },
        data: { status: nextStatus },
      });
      await this.inventory.reverseForVoid(tx, {
        tenantId: user.tenantId,
        branchId: order.branchId,
        orderId: id,
        actorId: manager.id,
      });
    });
    await this.audit.append({
      tenantId: user.tenantId,
      branchId: order.branchId,
      actorId: user.sub,
      action: dto.type === 'REFUND' ? 'ORDER_REFUND' : 'ORDER_VOID',
      entityType: 'Order',
      entityId: id,
      afterJson: {
        reasonText: dto.reasonText,
        requestedBy: user.sub,
        approvedBy: manager.id,
      },
    });
    return this.get(user, id);
  }

  vietqr(order: { orderNo: string; grandTotal: unknown; tenantId: string }) {
    const amount = toNumber(order.grandTotal as never);
    return {
      amount,
      content: `FNBOSAI ${order.orderNo}`,
      payload: `VIETQR|${order.orderNo}|${amount}`,
    };
  }

  mismatches(user: AuthUser, branchId: string) {
    assertBranchAccess(user, branchId);
    return this.prisma.offlinePriceMismatch.findMany({
      where: { tenantId: user.tenantId, reviewed: false, order: { branchId } },
      include: { order: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  private assertPayments(payments: PaymentLineDto[], grandTotal: number, offline: boolean) {
    if (offline && payments.some((p) => p.method !== 'CASH')) {
      throw new BadRequestException('Khi offline chỉ được bán bằng tiền mặt');
    }
    const sum = payments.reduce((s, p) => s + p.amount, 0);
    if (Math.round(sum) !== Math.round(grandTotal)) {
      throw new BadRequestException('Tổng các phương thức thanh toán phải khớp tổng bill');
    }
    for (const p of payments) {
      if (p.method !== 'CASH' && p.tendered && p.tendered !== p.amount) {
        throw new BadRequestException('Tiền thừa chỉ tính cho tiền mặt');
      }
      if (p.method === 'CASH' && (p.tendered ?? p.amount) < p.amount) {
        throw new BadRequestException('Tiền mặt khách đưa không đủ');
      }
    }
  }

  private async requireMutable(user: AuthUser, id: string) {
    const order = await this.get(user, id);
    if (order.status !== 'OPEN' && order.status !== 'HELD') {
      throw new BadRequestException('Bill đã thanh toán không được sửa');
    }
    const shift = await this.prisma.shift.findFirst({
      where: { id: order.shiftId, tenantId: user.tenantId },
    });
    if (!shift || shift.status !== 'OPEN') {
      throw new BadRequestException('Ca đã khoá');
    }
    return order;
  }

  private async recalc(tenantId: string, orderId: string) {
    const order = await this.prisma.order.findFirstOrThrow({
      where: { id: orderId, tenantId },
      include: { lines: true },
    });
    const subtotal = order.lines.reduce((s, l) => s + toNumber(l.lineTotal), 0);
    const totals = await this.pricing.totals(
      tenantId,
      order.branchId,
      subtotal,
      toNumber(order.discountTotal),
    );
    await this.prisma.order.update({
      where: { id: orderId },
      data: {
        subtotal: toDecimal(totals.subtotal),
        taxTotal: toDecimal(totals.taxTotal),
        grandTotal: toDecimal(totals.grandTotal),
      },
    });
  }

  private async nextOrderNo(tenantId: string, branchId: string) {
    const branch = await this.prisma.branch.findFirstOrThrow({
      where: { id: branchId, tenantId },
    });
    const count = await this.prisma.order.count({ where: { tenantId, branchId } });
    return `${branch.code}-${String(count + 1).padStart(4, '0')}-${randomUUID().slice(0, 4)}`;
  }
}
