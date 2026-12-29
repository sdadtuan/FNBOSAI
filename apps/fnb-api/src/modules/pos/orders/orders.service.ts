import {
  BadRequestException,
  ConflictException,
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
import { assertBranchAccess, scopedBranchIds } from '../../../common/branch-scope';
import { assertPeriodOpenForBranch, isPeriodClosedForBranch } from '../../../common/accounting-period';
import { resolveKitchenStationId } from '../../../common/kitchen-station';
import { serializeDecimals, toDecimal, toNumber } from '../../../common/money';
import { PricingService, LineInput, QuotedLine } from '../pricing/pricing.service';
import { ShiftsService } from '../shifts/shifts.service';
import { PrintService } from '../print/print.service';
import { OutboxWorker } from '../print/outbox.worker';
import { InventoryService } from '../../inventory/inventory.service';
import { COST_VIEW_ROLES } from '../../../common/types';
import { PAYMENT_PAID_HOOK, PaymentPaidHook } from '../payments/payment-hook';
import { PromotionsService } from '../promotions/promotions.service';
import { AddComboDto } from '../promotions/dto';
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
    private readonly outbox: OutboxWorker,
    @Inject(PAYMENT_PAID_HOOK) private readonly paidHook: PaymentPaidHook,
    private readonly inventory: InventoryService,
    private readonly promotions: PromotionsService,
  ) {}

  private include = {
    lines: { include: { options: true } },
    payments: true,
    voids: true,
    mismatches: true,
    discounts: true,
  } as const;

  async get(user: AuthUser, id: string) {
    const order = await this.prisma.order.findFirst({
      where: { id, tenantId: user.tenantId },
      include: this.include,
    });
    if (!order) throw new NotFoundException('Không tìm thấy đơn');
    assertBranchAccess(user, order.branchId);
    return this.hideCost(user, order);
  }

  private hideCost<T>(user: AuthUser, payload: T): T {
    if (!payload || COST_VIEW_ROLES.includes(user.roleCode)) return payload;
    const strip = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(strip);
      if (!value || typeof value !== 'object') return value;
      if (value instanceof Date || value instanceof Prisma.Decimal) return value;
      const row = value as Record<string, unknown>;
      const next: Record<string, unknown> = {};
      for (const [key, nested] of Object.entries(row)) {
        if (key === 'costTotal' || key === 'bomSnapshot') continue;
        next[key] = strip(nested);
      }
      return next;
    };
    return strip(payload) as T;
  }

  async setPrep(user: AuthUser, orderId: string, lineId: string, prepStatus: 'QUEUED' | 'IN_PROGRESS' | 'DONE') {
    const order = await this.get(user, orderId);
    const line = await this.prisma.orderLine.findFirst({
      where: { id: lineId, orderId, tenantId: user.tenantId },
    });
    if (!line) throw new NotFoundException('Không tìm thấy dòng món');
    const rank = { QUEUED: 0, IN_PROGRESS: 1, DONE: 2 };
    if (
      order.status === 'PAID' &&
      user.roleCode === 'CASHIER' &&
      rank[prepStatus] < rank[line.prepStatus]
    ) {
      throw new ForbiddenException('Thu ngân không được hạ trạng thái pha chế của bill đã thanh toán');
    }
    await this.prisma.orderLine.update({ where: { id: lineId }, data: { prepStatus } });
    return this.get(user, order.id);
  }

  async list(user: AuthUser, branchId: string, q?: string, status?: string) {
    assertBranchAccess(user, branchId);
    const rows = await this.prisma.order.findMany({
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
    return this.hideCost(user, rows);
  }

  async create(user: AuthUser, dto: CreateOrderDto) {
    assertBranchAccess(user, dto.branchId);
    const requestHash = createHash('sha256').update(JSON.stringify(dto)).digest('hex');
    const cached = await this.prisma.idempotencyKey.findFirst({
      where: { tenantId: user.tenantId, endpoint: 'POST /pos/orders', key: dto.idempotencyKey },
    });
    if (cached) {
      if (cached.requestHash !== requestHash) {
        throw new ConflictException('Idempotency key đã dùng cho nội dung khác');
      }
      return this.hideCost(user, cached.responseJson);
    }
    const existing = await this.prisma.order.findFirst({
      where: {
        tenantId: user.tenantId,
        OR: [{ idempotencyKey: dto.idempotencyKey }, { clientOrderId: dto.clientOrderId }],
      },
      include: this.include,
    });
    if (existing) {
      assertBranchAccess(user, existing.branchId);
      if (existing.branchId !== dto.branchId) {
        throw new ForbiddenException('Bạn không được thao tác trên chi nhánh này');
      }
      if (existing.idempotencyKey === dto.idempotencyKey && existing.orderType !== dto.orderType) {
        throw new ConflictException('Idempotency key đã dùng cho nội dung khác');
      }
      return this.hideCost(user, existing);
    }

    const shift = await this.shifts.requireOpenShift(user.tenantId, dto.branchId);
    const orderNo = await this.nextOrderNo(user.tenantId, dto.branchId);
    const quoted: QuotedLine[] = [];
    for (const line of dto.lines ?? []) {
      quoted.push(await this.pricing.quoteLine(user.tenantId, dto.branchId, line));
    }
    let orderId: string;
    try {
      orderId = await this.prisma.$transaction(async (tx) => {
        const createdOrder = await tx.order.create({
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
        for (const line of quoted) {
          await tx.orderLine.create({
            data: {
              tenantId: user.tenantId,
              orderId: createdOrder.id,
              menuItemId: line.menuItemId,
              variantId: line.variantId,
              itemName: line.itemName,
              variantName: line.variantName,
              qty: line.qty,
              unitPrice: toDecimal(line.unitPrice),
              lineTotal: toDecimal(line.lineTotal),
              priceSource: line.priceSource,
              note: line.note,
              options: {
                create: line.options.map((o) => ({
                  tenantId: user.tenantId,
                  optionId: o.optionId,
                  groupName: o.groupName,
                  nameSnapshot: o.nameSnapshot,
                  priceDelta: toDecimal(o.priceDelta),
                })),
              },
            },
          });
        }
        return createdOrder.id;
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        for (let i = 0; i < 20; i++) {
          const raced = await this.prisma.order.findFirst({
            where: {
              tenantId: user.tenantId,
              OR: [{ idempotencyKey: dto.idempotencyKey }, { clientOrderId: dto.clientOrderId }],
            },
            include: this.include,
          });
          if (raced && (raced.status !== 'OPEN' || raced.lines.length >= quoted.length)) {
            assertBranchAccess(user, raced.branchId);
            return this.hideCost(user, raced);
          }
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        const raced = await this.prisma.order.findFirst({
          where: {
            tenantId: user.tenantId,
            OR: [{ idempotencyKey: dto.idempotencyKey }, { clientOrderId: dto.clientOrderId }],
          },
          include: this.include,
        });
        if (raced) {
          assertBranchAccess(user, raced.branchId);
          return this.hideCost(user, raced);
        }
      }
      throw err;
    }
    await this.recalc(user.tenantId, orderId);
    const created = await this.get(user, orderId);
    await this.prisma.idempotencyKey.create({
      data: {
        tenantId: user.tenantId,
        key: dto.idempotencyKey,
        endpoint: 'POST /pos/orders',
        orderId,
        requestHash,
        responseJson: serializeDecimals(created) as Prisma.InputJsonValue,
        expiresAt: new Date(Date.now() + 7 * 24 * 3600 * 1000),
      },
    });
    return created;
  }

  async update(user: AuthUser, id: string, dto: UpdateOrderDto) {
    const order = await this.requireMutable(user, id);
    if (dto.orderType && dto.orderType !== order.orderType) {
      await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM orders WHERE id = ${id} AND tenant_id = ${user.tenantId} FOR UPDATE`;
        const locked = await tx.order.findFirst({ where: { id, tenantId: user.tenantId } });
        if (!locked || (locked.status !== 'OPEN' && locked.status !== 'HELD')) {
          throw new BadRequestException('Bill đã thanh toán không được sửa');
        }
        await tx.order.update({ where: { id: order.id }, data: { orderType: dto.orderType } });
        // Promotions can be scoped by order type, so the totals must follow the new type.
        await this.recalcLocked(tx, user.tenantId, id);
      });
    }
    return this.get(user, id);
  }

  async replaceLines(user: AuthUser, orderId: string, lines: LineInput[]) {
    if (!lines.length) throw new BadRequestException('Đơn chưa có món');
    const order = await this.requireMutable(user, orderId);
    if (order.pendingPeriodReview) throw new BadRequestException('Bill chờ xử lý kỳ khoá, không sửa món');
    const quoted: QuotedLine[] = [];
    for (const input of lines) {
      quoted.push(await this.pricing.quoteLine(user.tenantId, order.branchId, input));
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId} AND tenant_id = ${user.tenantId} FOR UPDATE`;
      const locked = await tx.order.findFirst({ where: { id: orderId, tenantId: user.tenantId } });
      if (!locked || (locked.status !== 'OPEN' && locked.status !== 'HELD')) {
        throw new BadRequestException('Bill đã thanh toán không được sửa');
      }
      const existing = await tx.orderLine.findMany({ where: { orderId, tenantId: user.tenantId }, select: { id: true } });
      const lineIds = existing.map((l) => l.id);
      if (lineIds.length) {
        await tx.orderLineOption.deleteMany({ where: { tenantId: user.tenantId, orderLineId: { in: lineIds } } });
        await tx.orderLine.deleteMany({ where: { id: { in: lineIds } } });
      }
      for (const row of quoted) {
        await tx.orderLine.create({
          data: {
            tenantId: user.tenantId,
            orderId,
            menuItemId: row.menuItemId,
            variantId: row.variantId,
            itemName: row.itemName,
            variantName: row.variantName,
            qty: row.qty,
            unitPrice: toDecimal(row.unitPrice),
            lineTotal: toDecimal(row.lineTotal),
            priceSource: row.priceSource,
            note: row.note,
            options: {
              create: row.options.map((o) => ({
                tenantId: user.tenantId,
                optionId: o.optionId,
                groupName: o.groupName,
                nameSnapshot: o.nameSnapshot,
                priceDelta: toDecimal(o.priceDelta),
              })),
            },
          },
        });
      }
    });
    await this.recalc(user.tenantId, orderId);
    return this.get(user, orderId);
  }

  async listPeriodReview(user: AuthUser, branchId?: string) {
    if (!['OWNER', 'ACCOUNTANT_HR'].includes(user.roleCode)) {
      throw new ForbiddenException('Chỉ chủ quán hoặc kế toán được xử lý bill chờ kỳ');
    }
    if (branchId) assertBranchAccess(user, branchId);
    const ids = scopedBranchIds(user);
    return this.prisma.order.findMany({
      where: {
        tenantId: user.tenantId,
        pendingPeriodReview: true,
        ...(branchId ? { branchId } : ids ? { branchId: { in: ids } } : {}),
      },
      include: this.include,
      orderBy: { createdAt: 'desc' },
    });
  }

  async processPeriodReview(user: AuthUser, id: string, reason?: string) {
    if (!['OWNER', 'ACCOUNTANT_HR'].includes(user.roleCode)) {
      throw new ForbiddenException('Chỉ chủ quán hoặc kế toán được xử lý bill chờ kỳ');
    }
    if (!reason?.trim()) throw new BadRequestException('Xử lý bill chờ kỳ bắt buộc có lý do');
    const order = await this.prisma.order.findFirst({ where: { id, tenantId: user.tenantId } });
    if (!order || !order.pendingPeriodReview) throw new BadRequestException('Bill không chờ xử lý kỳ khoá');
    assertBranchAccess(user, order.branchId);
    await assertPeriodOpenForBranch(this.prisma, user.tenantId, order.branchId, new Date());
    const payments = Array.isArray(order.pendingPaymentsJson) ? order.pendingPaymentsJson as Array<{ method: 'CASH' | 'BANK_QR'; amount: number; tendered?: number }> : [];
    if (!payments.length) throw new BadRequestException('Bill chờ kỳ chưa có thanh toán lưu sẵn');
    await this.prisma.order.update({
      where: { id },
      data: { status: 'OPEN', pendingPeriodReview: false },
    });
    try {
      await this.pay(
        user,
        id,
        {
          idempotencyKey: `period-review:${id}`,
          payments,
          offline: true,
        },
        { fromSync: true, allowClosedShift: true },
      );
    } catch (err) {
      await this.prisma.order.update({
        where: { id },
        data: { status: 'HELD', pendingPeriodReview: true },
      });
      throw err;
    }
    await this.prisma.order.update({
      where: { id },
      data: { pendingPeriodReview: false, pendingPaymentsJson: Prisma.JsonNull },
    });
    await this.audit.append({
      tenantId: user.tenantId,
      branchId: order.branchId,
      actorId: user.sub,
      action: 'ORDER_PERIOD_REVIEW',
      entityType: 'Order',
      entityId: id,
      afterJson: { reason, paidAt: new Date().toISOString() },
    });
    return this.get(user, id);
  }

  async addLine(user: AuthUser, orderId: string, input: LineInput) {
    const order = await this.requireMutable(user, orderId);
    const quoted = await this.pricing.quoteLine(user.tenantId, order.branchId, input);
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId} AND tenant_id = ${user.tenantId} FOR UPDATE`;
      const locked = await tx.order.findFirst({ where: { id: orderId, tenantId: user.tenantId } });
      if (!locked || (locked.status !== 'OPEN' && locked.status !== 'HELD')) {
        throw new BadRequestException('Bill đã thanh toán không được sửa');
      }
      const menuItem = await tx.menuItem.findFirst({
        where: { id: quoted.menuItemId, tenantId: user.tenantId },
        select: { stationId: true, slaMinutes: true },
      });
      const stationId = await resolveKitchenStationId(
        tx,
        user.tenantId,
        locked!.branchId,
        menuItem?.stationId ?? null,
      );
      await tx.orderLine.create({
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
          priceSource: quoted.priceSource,
          note: quoted.note,
          stationId: stationId ?? undefined,
          slaMinutes: menuItem?.slaMinutes ?? undefined,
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
      await this.recalcLocked(tx, user.tenantId, orderId);
    });
    return this.get(user, orderId);
  }

  async updateLine(user: AuthUser, orderId: string, lineId: string, input: LineInput) {
    await this.requireMutable(user, orderId);
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId} AND tenant_id = ${user.tenantId} FOR UPDATE`;
      const locked = await tx.order.findFirst({ where: { id: orderId, tenantId: user.tenantId } });
      if (!locked || (locked.status !== 'OPEN' && locked.status !== 'HELD')) {
        throw new BadRequestException('Bill đã thanh toán không được sửa');
      }
      const line = await tx.orderLine.findFirst({
        where: { id: lineId, orderId, tenantId: user.tenantId },
      });
      if (!line) throw new NotFoundException('Không tìm thấy dòng món');
      if (line.comboInstanceId) throw new BadRequestException('Món trong combo không sửa riêng; xoá combo và thêm lại');
      await tx.orderLineOption.deleteMany({
        where: { tenantId: user.tenantId, orderLineId: lineId },
      });
      await tx.orderLine.delete({ where: { id: lineId } });
    });
    return this.addLine(user, orderId, input);
  }

  async removeLine(user: AuthUser, orderId: string, lineId: string) {
    await this.requireMutable(user, orderId);
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId} AND tenant_id = ${user.tenantId} FOR UPDATE`;
      const locked = await tx.order.findFirst({ where: { id: orderId, tenantId: user.tenantId } });
      if (!locked || (locked.status !== 'OPEN' && locked.status !== 'HELD')) {
        throw new BadRequestException('Bill đã thanh toán không được sửa');
      }
      const line = await tx.orderLine.findFirst({
        where: { id: lineId, orderId, tenantId: user.tenantId },
      });
      if (!line) throw new NotFoundException('Không tìm thấy dòng món');
      if (line.comboInstanceId) {
        await tx.orderLine.deleteMany({
          where: { orderId, tenantId: user.tenantId, comboInstanceId: line.comboInstanceId },
        });
      } else {
        await tx.orderLine.delete({ where: { id: lineId } });
      }
    });
    await this.recalc(user.tenantId, orderId);
    return this.get(user, orderId);
  }

  async hold(user: AuthUser, id: string) {
    const order = await this.requireMutable(user, id);
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${id} AND tenant_id = ${user.tenantId} FOR UPDATE`;
      const locked = await tx.order.findFirst({ where: { id, tenantId: user.tenantId } });
      if (!locked || (locked.status !== 'OPEN' && locked.status !== 'HELD')) {
        throw new BadRequestException('Bill đã thanh toán không được sửa');
      }
      await tx.order.update({ where: { id: order.id }, data: { status: 'HELD' } });
    });
    return this.get(user, id);
  }

  async recall(user: AuthUser, id: string) {
    const order = await this.get(user, id);
    if (order.status !== 'HELD') throw new BadRequestException('Đơn không ở trạng thái treo');
    if (order.pendingPeriodReview) throw new BadRequestException('Bill chờ xử lý kỳ khoá, không gọi lại');
    await this.shifts.requireOpenShift(user.tenantId, order.branchId);
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${id} AND tenant_id = ${user.tenantId} FOR UPDATE`;
      const locked = await tx.order.findFirst({ where: { id, tenantId: user.tenantId } });
      if (!locked || locked.status !== 'HELD') throw new BadRequestException('Đơn không ở trạng thái treo');
      await tx.order.update({ where: { id }, data: { status: 'OPEN' } });
    });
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
    if (amount > 0) {
      const applied = await this.prisma.orderDiscount.findMany({
        where: { tenantId: user.tenantId, orderId: id, promotionId: { not: null } },
        select: { promotionId: true },
      });
      const exclusive = applied.length
        ? await this.prisma.promotion.findFirst({
            where: {
              tenantId: user.tenantId,
              id: { in: applied.map((a) => a.promotionId!) },
              exclusive: true,
            },
          })
        : null;
      if (exclusive) {
        throw new BadRequestException(`CTKM ${exclusive.code} không cộng dồn với giảm giá tay (BR-03)`);
      }
      if (amount > subtotal - toNumber(order.promotionDiscount)) {
        throw new BadRequestException('Giảm giá tay cộng CTKM vượt giá trị đơn');
      }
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
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${id} AND tenant_id = ${user.tenantId} FOR UPDATE`;
      const locked = await tx.order.findFirst({ where: { id, tenantId: user.tenantId } });
      if (!locked || (locked.status !== 'OPEN' && locked.status !== 'HELD')) {
        throw new BadRequestException('Bill đã thanh toán không được sửa');
      }
      await tx.order.update({
        where: { id },
        data: {
          manualDiscount: toDecimal(amount),
          discountPercent: dto.percent ?? null,
          discountReason: dto.reason,
          discountApprovedBy: approvedBy,
        },
      });
      await this.recalcLocked(tx, user.tenantId, id);
    });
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

  async pay(user: AuthUser, id: string, dto: PayOrderDto, opts?: { fromSync?: boolean; allowClosedShift?: boolean }) {
    if (dto.offline && !opts?.fromSync) {
      throw new BadRequestException('Chỉ luồng đồng bộ offline của máy chủ được đánh dấu offline');
    }
    const requestHash = createHash('sha256').update(JSON.stringify({ id, ...dto })).digest('hex');
    const cached = await this.prisma.idempotencyKey.findFirst({
      where: { tenantId: user.tenantId, endpoint: 'POST /pos/orders/:id/pay', key: dto.idempotencyKey },
    });
    if (cached) {
      if (cached.requestHash !== requestHash || (cached.orderId && cached.orderId !== id)) {
        throw new ConflictException('Idempotency key đã dùng cho nội dung khác');
      }
      return this.hideCost(user, cached.responseJson);
    }

    const order = await this.get(user, id);
    if (order.status === 'PAID') {
      return order;
    }
    if (order.status !== 'OPEN') {
      throw new BadRequestException('Chỉ thanh toán đơn đang mở');
    }
    if (!opts?.allowClosedShift) {
      await this.shifts.requireOpenShift(user.tenantId, order.branchId);
    }
    if (order.pendingPeriodReview) {
      throw new BadRequestException('Bill chờ xử lý kỳ khoá, không thanh toán thông thường');
    }
    let occurredAt = new Date();
    if (opts?.fromSync) {
      occurredAt = dto.occurredAt ? new Date(dto.occurredAt) : new Date();
      if (Number.isNaN(occurredAt.getTime()) || occurredAt.getTime() > Date.now() + 60_000) {
        throw new BadRequestException('Thời điểm bán offline không hợp lệ');
      }
    }
    if (!opts?.fromSync) {
      await assertPeriodOpenForBranch(this.prisma, user.tenantId, order.branchId, occurredAt);
    }
    const offline = Boolean(opts?.fromSync);
    const collected = dto.payments.reduce((s, p) => s + p.amount, 0);

    const outcome = await this.prisma.$transaction(async (tx) => {
      const again = await tx.idempotencyKey.findFirst({
        where: { tenantId: user.tenantId, endpoint: 'POST /pos/orders/:id/pay', key: dto.idempotencyKey },
      });
      if (again) {
        if (again.requestHash !== requestHash) {
          throw new ConflictException('Idempotency key đã dùng cho nội dung khác');
        }
        return { replay: true as const, result: again.responseJson };
      }

      await tx.$queryRaw`SELECT id FROM shifts WHERE id = ${order.shiftId} AND tenant_id = ${user.tenantId} FOR KEY SHARE`;
      const shift = await tx.shift.findFirst({ where: { id: order.shiftId, tenantId: user.tenantId } });
      if (!shift || (shift.status !== 'OPEN' && !opts?.allowClosedShift)) {
        throw new BadRequestException('Ca đã khoá');
      }
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${id} AND tenant_id = ${user.tenantId} FOR UPDATE`;
      const current = await tx.order.findFirst({ where: { id, tenantId: user.tenantId } });
      if (!current) throw new NotFoundException('Không tìm thấy đơn');
      if (current.status === 'PAID') {
        return { replay: true as const, result: await tx.order.findFirst({ where: { id, tenantId: user.tenantId }, include: this.include }) };
      }
      if (current.status !== 'OPEN') {
        throw new BadRequestException('Chỉ thanh toán đơn đang mở');
      }
      if (current.isSplitHost) {
        throw new BadRequestException('Bill chia: thanh toán từng phần con, không thanh toán bill gốc');
      }

      const isSplitChild = Boolean(current.parentOrderId && current.splitShareAmount != null);

      // Totals, the payment check and voucher usage are all decided under the order row lock,
      // so a concurrent line edit either lands before (and changes grandTotal) or waits and sees PAID.
      if (!isSplitChild) {
        await this.recalcLocked(tx, user.tenantId, id);
      }
      const locked = await tx.order.findFirstOrThrow({
        where: { id, tenantId: user.tenantId },
        include: { lines: { select: { id: true } } },
      });
      if (!isSplitChild && !locked.lines.length) throw new BadRequestException('Đơn chưa có món');
      if (!isSplitChild && locked.tableId) {
        const unsent = await tx.orderLine.count({
          where: {
            tenantId: user.tenantId,
            orderId: locked.id,
            kitchenLineStatus: { in: ['NEW', 'HELD'] },
          },
        });
        if (unsent > 0) {
          throw new BadRequestException('Còn món chưa gửi bếp, không thể thanh toán');
        }
      }
      if (offline && toNumber(locked.grandTotal) <= 0) {
        throw new BadRequestException('Đơn đồng bộ chưa có tổng tiền hợp lệ');
      }
      this.assertDiscountAtPay(user, locked);
      const grandTotal = isSplitChild
        ? toNumber(locked.splitShareAmount!)
        : toNumber(locked.grandTotal);
      const mismatch = dto.clientGrandTotal != null && Math.round(dto.clientGrandTotal) !== grandTotal;
      if (offline && mismatch) {
        this.assertPayments(dto.payments, collected, true);
      } else {
        this.assertPayments(dto.payments, grandTotal, offline);
      }

      if (locked.voucherId) {
        await tx.$queryRaw`SELECT id FROM vouchers WHERE id = ${locked.voucherId} AND tenant_id = ${user.tenantId} FOR UPDATE`;
        const voucher = await tx.voucher.findFirst({
          where: { id: locked.voucherId, tenantId: user.tenantId },
          include: { promotion: true },
        });
        if (!voucher) throw new BadRequestException('Voucher không hợp lệ');
        this.promotions.assertVoucherUsable(voucher);
        await tx.voucher.update({ where: { id: voucher.id }, data: { usedCount: { increment: 1 } } });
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
        data: { status: 'PAID', paidAt: occurredAt },
      });

      await this.paidHook.onPaidInTransaction(tx, {
        tenantId: user.tenantId,
        branchId: locked.branchId,
        orderId: locked.id,
        shiftId: locked.shiftId,
        offline,
      });

      if (mismatch) {
        await tx.offlinePriceMismatch.create({
          data: {
            tenantId: user.tenantId,
            orderId: locked.id,
            detailJson: {
              clientGrandTotal: dto.clientGrandTotal,
              serverGrandTotal: grandTotal,
              collectedAmount: collected,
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
          endpoint: 'POST /pos/orders/:id/pay',
          orderId: locked.id,
          requestHash,
          responseJson: serializeDecimals(result) as Prisma.InputJsonValue,
          expiresAt: new Date(Date.now() + 7 * 24 * 3600 * 1000),
        },
      });
      return { replay: false as const, result, grandTotal, mismatch };
    });
    if (outcome.replay) return this.hideCost(user, outcome.result);
    const { result: paid, grandTotal, mismatch } = outcome;

    try {
      await this.outbox.processPending();
    } catch {
      // Payment is already committed; the outbox worker retries unfinished print events.
    }
    await this.audit.append({
      tenantId: user.tenantId,
      branchId: order.branchId,
      actorId: user.sub,
      action: 'ORDER_PAID',
      entityType: 'Order',
      entityId: id,
      afterJson: { grandTotal, mismatch },
    });
    return this.hideCost(user, paid);
  }

  async sync(user: AuthUser, dto: SyncOrderDto) {
    const requestHash = createHash('sha256').update(JSON.stringify(dto)).digest('hex');
    const cached = await this.prisma.idempotencyKey.findFirst({
      where: { tenantId: user.tenantId, endpoint: 'POST /pos/orders/sync', key: dto.idempotencyKey },
    });
    if (cached) {
      if (cached.requestHash !== requestHash) {
        throw new ConflictException('Idempotency key đã dùng cho nội dung khác');
      }
      return this.hideCost(user, cached.responseJson);
    }
    const existing = await this.prisma.order.findFirst({
      where: {
        tenantId: user.tenantId,
        OR: [{ idempotencyKey: dto.idempotencyKey }, { clientOrderId: dto.clientOrderId }],
      },
      include: this.include,
    });
    if (existing) assertBranchAccess(user, existing.branchId);
    if (existing?.status === 'PAID') return this.hideCost(user, existing);
    if (existing?.pendingPeriodReview) return this.hideCost(user, existing);

    const occurredAt = dto.occurredAt ? new Date(dto.occurredAt) : new Date();
    if (Number.isNaN(occurredAt.getTime()) || occurredAt.getTime() > Date.now() + 60_000) {
      throw new BadRequestException('Thời điểm bán offline không hợp lệ');
    }

    let created =
      existing ??
      (await this.create(user, {
        branchId: dto.branchId,
        orderType: dto.orderType,
        clientOrderId: dto.clientOrderId,
        idempotencyKey: dto.idempotencyKey,
        lines: dto.lines,
      }));
    if (
      created &&
      typeof created === 'object' &&
      'id' in created &&
      'status' in created &&
      created.status === 'OPEN' &&
      dto.lines?.length &&
      (!('lines' in created) || !Array.isArray(created.lines) || created.lines.length < dto.lines.length)
    ) {
      for (const line of dto.lines.slice(Array.isArray(created.lines) ? created.lines.length : 0)) {
        await this.addLine(user, String(created.id), line);
      }
      created = await this.get(user, String(created.id));
    }
    const createdId =
      created && typeof created === 'object' && 'id' in created ? String(created.id) : '';
    if (!createdId) throw new BadRequestException('Không tạo được đơn đồng bộ');

    if (await isPeriodClosedForBranch(this.prisma, user.tenantId, dto.branchId, occurredAt)) {
      await this.prisma.order.update({
        where: { id: createdId },
        data: {
          status: 'HELD',
          pendingPeriodReview: true,
          pendingPaymentsJson: dto.payments as unknown as Prisma.InputJsonValue,
        },
      });
      const held = await this.get(user, createdId);
      return this.hideCost(user, held);
    }

    const paid = await this.pay(
      user,
      createdId,
      {
        idempotencyKey: `${dto.idempotencyKey}:pay`,
        payments: dto.payments,
        clientGrandTotal: dto.clientGrandTotal,
        offline: true,
        occurredAt: dto.occurredAt,
      },
      { fromSync: true },
    );
    try {
      await this.prisma.idempotencyKey.create({
        data: {
          tenantId: user.tenantId,
          key: dto.idempotencyKey,
          endpoint: 'POST /pos/orders/sync',
          orderId: createdId,
          requestHash,
          responseJson: serializeDecimals(paid) as Prisma.InputJsonValue,
          expiresAt: new Date(Date.now() + 7 * 24 * 3600 * 1000),
        },
      });
    } catch (err) {
      if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) throw err;
    }
    return this.hideCost(user, paid);
  }

  async voidOrRefund(user: AuthUser, id: string, dto: VoidOrderDto) {
    if (!dto.reasonText?.trim()) {
      throw new BadRequestException('Huỷ/hoàn bill bắt buộc có lý do');
    }
    if (!dto.managerPin) {
      throw new BadRequestException('Huỷ/hoàn bill bắt buộc PIN quản lý');
    }
    if (dto.idempotencyKey) {
      const cached = await this.prisma.idempotencyKey.findFirst({
        where: { tenantId: user.tenantId, endpoint: 'POST /pos/orders/:id/void', key: dto.idempotencyKey },
      });
      if (cached) return this.hideCost(user, cached.responseJson);
      const replay = await this.prisma.orderVoidRefund.findFirst({
        where: { tenantId: user.tenantId, idempotencyKey: dto.idempotencyKey },
      });
      if (replay) return this.get(user, replay.orderId);
    }
    const order = await this.get(user, id);
    if (order.status !== 'PAID') {
      throw new BadRequestException('Chỉ huỷ/hoàn bill đã thanh toán');
    }
    await assertPeriodOpenForBranch(
      this.prisma,
      user.tenantId,
      order.branchId,
      dto.occurredAt ? new Date(dto.occurredAt) : new Date(),
    );
    const manager = await this.shifts.verifyManagerPin(
      user.tenantId,
      order.branchId,
      dto.managerPin,
    );
    if (!dto.prepStatus) {
      throw new BadRequestException('Quản lý phải xác nhận trạng thái pha chế khi huỷ bill');
    }
    const grandTotal = toNumber(order.grandTotal);
    const alreadyRefunded = toNumber(order.refundedTotal);
    const amount = dto.amount ?? grandTotal - alreadyRefunded;
    if (amount <= 0 || amount > grandTotal - alreadyRefunded) {
      throw new BadRequestException('Số tiền hoàn không hợp lệ');
    }
    const remaining = grandTotal - alreadyRefunded;
    const partial = dto.type === 'REFUND' && amount < remaining;
    const nextStatus = partial ? 'PAID' : dto.type === 'REFUND' ? 'REFUNDED' : 'VOIDED';
    const openShift = await this.shifts.requireOpenShift(user.tenantId, order.branchId);
    const ratio = grandTotal > 0 ? amount / grandTotal : 1;
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${id} AND tenant_id = ${user.tenantId} FOR UPDATE`;
      const locked = await tx.order.findFirst({ where: { id, tenantId: user.tenantId } });
      if (!locked || locked.status !== 'PAID') {
        throw new BadRequestException('Chỉ huỷ/hoàn bill đã thanh toán');
      }
      if (dto.idempotencyKey) {
        const replay = await tx.orderVoidRefund.findFirst({
          where: { tenantId: user.tenantId, idempotencyKey: dto.idempotencyKey },
        });
        if (replay) return;
      }
      const lockedRefunded = toNumber(locked.refundedTotal);
      if (amount > grandTotal - lockedRefunded) {
        throw new BadRequestException('Số tiền hoàn không hợp lệ');
      }
      if (dto.type === 'VOID') {
        const alreadyVoid = await tx.orderVoidRefund.findFirst({
          where: { tenantId: user.tenantId, orderId: id },
        });
        if (alreadyVoid) throw new BadRequestException('Bill đã được huỷ hoặc hoàn');
      }
      await tx.orderVoidRefund.create({
        data: {
          tenantId: user.tenantId,
          orderId: id,
          type: dto.type,
          reasonText: dto.reasonText,
          amount: toDecimal(amount),
          requestedBy: user.sub,
          approvedBy: manager.id,
          idempotencyKey: dto.idempotencyKey,
        },
      });
      await tx.order.update({
        where: { id },
        data: { status: nextStatus, refundedTotal: toDecimal(lockedRefunded + amount) },
      });
      await tx.orderLine.updateMany({
        where: { tenantId: user.tenantId, orderId: id },
        data: { prepStatus: dto.prepStatus },
      });
      if (dto.type === 'VOID' && locked.voucherId) {
        // Conditional decrement: the counter never goes below zero.
        await tx.voucher.updateMany({
          where: { id: locked.voucherId, tenantId: user.tenantId, usedCount: { gt: 0 } },
          data: { usedCount: { decrement: 1 } },
        });
      }
      const cashPaid = order.payments.some((p) => p.method === 'CASH');
      if (cashPaid) {
        await tx.cashMovement.create({
          data: {
            tenantId: user.tenantId,
            shiftId: openShift.id,
            type: 'OUT',
            amount: toDecimal(amount),
            reason: `Hoàn bill ${order.orderNo}`,
          },
        });
      }
      await this.inventory.reverseForVoid(tx, {
        tenantId: user.tenantId,
        branchId: order.branchId,
        orderId: id,
        actorId: manager.id,
        ratio,
      });
    });
    const result = await this.get(user, id);
    if (dto.idempotencyKey) {
      try {
        await this.prisma.idempotencyKey.create({
          data: {
            tenantId: user.tenantId,
            key: dto.idempotencyKey,
            endpoint: 'POST /pos/orders/:id/void',
            orderId: id,
            requestHash: dto.idempotencyKey,
            responseJson: serializeDecimals(result) as Prisma.InputJsonValue,
            expiresAt: new Date(Date.now() + 7 * 24 * 3600 * 1000),
          },
        });
      } catch (err) {
        if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) throw err;
      }
    }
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
    return result;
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

  async cancel(user: AuthUser, id: string, reasonText: string) {
    if (!reasonText?.trim()) throw new BadRequestException('Huỷ đơn bắt buộc có lý do');
    const order = await this.requireMutable(user, id);
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${id} AND tenant_id = ${user.tenantId} FOR UPDATE`;
      const locked = await tx.order.findFirst({ where: { id, tenantId: user.tenantId } });
      if (!locked || (locked.status !== 'OPEN' && locked.status !== 'HELD')) {
        throw new BadRequestException('Chỉ huỷ đơn đang mở hoặc đang treo');
      }
      await tx.order.update({ where: { id: order.id }, data: { status: 'CANCELLED' } });
    });
    await this.audit.append({
      tenantId: user.tenantId,
      branchId: order.branchId,
      actorId: user.sub,
      action: 'ORDER_CANCEL',
      entityType: 'Order',
      entityId: id,
      afterJson: { reasonText },
    });
    return this.get(user, id);
  }

  private assertDiscountAtPay(
    user: AuthUser,
    order: { subtotal: unknown; discountTotal: unknown; manualDiscount: unknown; discountApprovedBy: string | null },
  ) {
    const subtotal = toNumber(order.subtotal as never);
    const discount = toNumber(order.discountTotal as never);
    if (discount < 0 || discount > subtotal) {
      throw new BadRequestException('Giảm giá không được vượt giá trị đơn');
    }
    // Automatic promotions are policy, not cashier discretion; only manual discounts count toward the limit.
    const manual = toNumber(order.manualDiscount as never);
    const pct = subtotal ? (manual / subtotal) * 100 : 0;
    if (user.roleCode === 'CASHIER' && pct > CASHIER_DISCOUNT_LIMIT_PCT && !order.discountApprovedBy) {
      throw new ForbiddenException('Giảm giá vượt hạn mức, cần quản lý duyệt');
    }
  }

  private async requireMutable(user: AuthUser, id: string) {
    const order = await this.get(user, id);
    if (order.status !== 'OPEN' && order.status !== 'HELD') {
      throw new BadRequestException('Bill đã thanh toán không được sửa');
    }
    if (order.isSplitHost) {
      throw new BadRequestException('Bill đã chia — không sửa trực tiếp, thanh toán từng phần con');
    }
    const shift = await this.prisma.shift.findFirst({
      where: { id: order.shiftId, tenantId: user.tenantId },
    });
    if (!shift || shift.status !== 'OPEN') {
      throw new BadRequestException('Ca đã khoá');
    }
    return order;
  }

  /**
   * Totals = lines − (manual discount + automatic promotions). Promotion discounts are
   * allocated to order lines and recorded per promotion for effectiveness reporting.
   */
  private async recalc(tenantId: string, orderId: string) {
    return this.prisma.$transaction((tx) => this.recalcLocked(tx, tenantId, orderId));
  }

  /** Used by tables-kds void/merge/split inside an open transaction. */
  async recalcInTransaction(tx: Prisma.TransactionClient, tenantId: string, orderId: string) {
    return this.recalcLocked(tx, tenantId, orderId);
  }

  /** Must run inside a transaction: the order row lock keeps totals from racing payment. */
  private async recalcLocked(tx: Prisma.TransactionClient, tenantId: string, orderId: string) {
    await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId} AND tenant_id = ${tenantId} FOR UPDATE`;
    const order = await tx.order.findFirstOrThrow({
      where: { id: orderId, tenantId },
      include: { lines: { include: { options: true } } },
    });
    if (order.status !== 'OPEN' && order.status !== 'HELD') return;
    const subtotal = order.lines.reduce((s, l) => s + toNumber(l.lineTotal), 0);
    let manual = toNumber(order.manualDiscount);
    if (order.discountPercent != null) {
      manual = Math.round((subtotal * order.discountPercent) / 100);
    }
    manual = Math.min(Math.max(0, manual), subtotal);
    const promo = await this.promotions.evaluateForOrder(tenantId, order, order.lines, manual);
    const discount = Math.min(subtotal, manual + promo.total);
    const totals = await this.pricing.totals(tenantId, order.branchId, subtotal, discount);
    const voucherApplied = !order.voucherId || promo.applied.some((a) => a.voucherId === order.voucherId);
    await tx.orderDiscount.deleteMany({ where: { tenantId, orderId } });
    for (const a of promo.applied) {
      await tx.orderDiscount.create({
        data: {
          tenantId,
          orderId,
          promotionId: a.promotionId,
          voucherId: a.voucherId,
          name: a.name,
          amount: toDecimal(a.amount),
          allocationJson: a.allocation,
        },
      });
    }
    for (const line of order.lines) {
      const value = promo.lineDiscounts[line.id] ?? 0;
      if (toNumber(line.discountAmount) !== value) {
        await tx.orderLine.update({ where: { id: line.id }, data: { discountAmount: toDecimal(value) } });
      }
    }
    await tx.order.update({
      where: { id: orderId },
      data: {
        subtotal: toDecimal(totals.subtotal),
        manualDiscount: toDecimal(manual),
        promotionDiscount: toDecimal(promo.total),
        discountTotal: toDecimal(discount),
        taxTotal: toDecimal(totals.taxTotal),
        grandTotal: toDecimal(totals.grandTotal),
        ...(voucherApplied ? {} : { voucherId: null }),
      },
    });
    return { ...promo, voucherDropped: !voucherApplied };
  }

  async reprice(user: AuthUser, id: string) {
    await this.requireMutable(user, id);
    await this.recalc(user.tenantId, id);
    return this.get(user, id);
  }

  /** FN-0604: attach a voucher; rejected with the reason when its promotion cannot apply. */
  async applyVoucher(user: AuthUser, id: string, code: string) {
    const order = await this.requireMutable(user, id);
    const voucher = await this.promotions.checkVoucher(user.tenantId, code);
    await this.prisma.$transaction(async (tx) => {
      await tx.order.update({ where: { id: order.id }, data: { voucherId: voucher.id } });
      const result = await this.recalcLocked(tx, user.tenantId, id);
      if (!result) throw new BadRequestException('Bill đã thanh toán không được sửa');
      if (!result.applied.some((a) => a.voucherId === voucher.id)) {
        const reason = result.skipped.find((s) => s.code === voucher.promotion.code)?.reason;
        throw new BadRequestException(
          `Voucher ${voucher.code} không áp được cho bill này${reason ? `: ${reason}` : ''}`,
        );
      }
    });
    await this.audit.append({
      tenantId: user.tenantId,
      branchId: order.branchId,
      actorId: user.sub,
      action: 'ORDER_VOUCHER_APPLY',
      entityType: 'Order',
      entityId: id,
      afterJson: { voucher: voucher.code, promotion: voucher.promotion.code },
    });
    return this.get(user, id);
  }

  async removeVoucher(user: AuthUser, id: string) {
    const order = await this.requireMutable(user, id);
    await this.prisma.order.update({ where: { id: order.id }, data: { voucherId: null } });
    await this.recalc(user.tenantId, id);
    return this.get(user, id);
  }

  async addCombo(user: AuthUser, id: string, dto: AddComboDto) {
    const order = await this.requireMutable(user, id);
    if (order.pendingPeriodReview) throw new BadRequestException('Bill chờ xử lý kỳ khoá, không sửa món');
    const { combo, sets } = await this.promotions.quoteCombo(user.tenantId, order.branchId, dto);
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${id} AND tenant_id = ${user.tenantId} FOR UPDATE`;
      const locked = await tx.order.findFirst({ where: { id, tenantId: user.tenantId } });
      if (!locked || (locked.status !== 'OPEN' && locked.status !== 'HELD')) {
        throw new BadRequestException('Bill đã thanh toán không được sửa');
      }
      for (const set of sets) {
        for (const line of set.lines) {
          await tx.orderLine.create({
            data: {
              tenantId: user.tenantId,
              orderId: id,
              menuItemId: line.menuItemId,
              variantId: line.variantId,
              itemName: line.itemName,
              variantName: line.variantName,
              qty: line.qty,
              unitPrice: toDecimal(line.unitPrice),
              lineTotal: toDecimal(line.lineTotal),
              priceSource: 'COMBO',
              comboId: combo.id,
              comboInstanceId: set.instanceId,
              note: combo.name,
              options: {
                create: line.options.map((o) => ({
                  tenantId: user.tenantId,
                  optionId: o.optionId,
                  groupName: o.groupName,
                  nameSnapshot: o.nameSnapshot,
                  priceDelta: toDecimal(o.priceDelta),
                })),
              },
            },
          });
        }
      }
    });
    await this.recalc(user.tenantId, id);
    return this.get(user, id);
  }

  private async nextOrderNo(tenantId: string, branchId: string) {
    const branch = await this.prisma.branch.findFirstOrThrow({
      where: { id: branchId, tenantId },
    });
    const count = await this.prisma.order.count({ where: { tenantId, branchId } });
    return `${branch.code}-${String(count + 1).padStart(4, '0')}-${randomUUID().slice(0, 4)}`;
  }
}
