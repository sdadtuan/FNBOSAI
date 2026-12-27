import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import { AuthUser, SHIFT_APPROVE_ROLES } from '../../../common/types';
import { assertBranchAccess } from '../../../common/branch-scope';
import { toDecimal, toNumber } from '../../../common/money';
import { AuthService } from '../../core/auth/auth.service';

export const SHIFT_DIFF_THRESHOLD = 10000;

@Injectable()
export class ShiftsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
  ) {}

  async current(user: AuthUser, branchId: string) {
    assertBranchAccess(user, branchId);
    return this.prisma.shift.findFirst({
      where: { tenantId: user.tenantId, branchId, status: { in: ['OPEN', 'PENDING_APPROVAL'] } },
      include: { cashMovements: true, cashCounts: true, adjustments: true },
      orderBy: { openedAt: 'desc' },
    });
  }

  async open(user: AuthUser, branchId: string, openingCash: number, deviceId?: string) {
    assertBranchAccess(user, branchId);
    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, tenantId: user.tenantId, status: 'ACTIVE' },
    });
    if (!branch) throw new NotFoundException('Không tìm thấy chi nhánh');
    if (deviceId) {
      const device = await this.prisma.device.findFirst({
        where: { id: deviceId, tenantId: user.tenantId, branchId },
      });
      if (!device) throw new BadRequestException('Thiết bị không thuộc chi nhánh');
    }
    const shift = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${user.tenantId}:${branchId}`}))`;
      const existing = await tx.shift.findFirst({
        where: { tenantId: user.tenantId, branchId, status: { in: ['OPEN', 'PENDING_APPROVAL'] } },
      });
      if (existing) throw new BadRequestException('Chi nhánh đang có ca mở');
      return tx.shift.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          deviceId,
          openedById: user.sub,
          openingCash: toDecimal(openingCash),
          status: 'OPEN',
        },
      });
    });
    await this.audit.append({
      tenantId: user.tenantId,
      branchId,
      actorId: user.sub,
      action: 'SHIFT_OPEN',
      entityType: 'Shift',
      entityId: shift.id,
      afterJson: { openingCash },
    });
    return shift;
  }

  async requireOpenShift(tenantId: string, branchId: string) {
    const shift = await this.prisma.shift.findFirst({
      where: { tenantId, branchId, status: 'OPEN' },
    });
    if (!shift) throw new BadRequestException('Chưa mở ca tại chi nhánh này');
    return shift;
  }

  async cashMove(
    user: AuthUser,
    shiftId: string,
    type: 'IN' | 'OUT',
    amount: number,
    reason: string,
  ) {
    const shift = await this.getOwned(user, shiftId);
    if (shift.status !== 'OPEN') {
      throw new BadRequestException('Ca đã khoá, không ghi thu/chi được');
    }
    const row = await this.prisma.cashMovement.create({
      data: {
        tenantId: user.tenantId,
        shiftId,
        type,
        amount: toDecimal(amount),
        reason,
      },
    });
    await this.audit.append({
      tenantId: user.tenantId,
      branchId: shift.branchId,
      actorId: user.sub,
      action: type === 'IN' ? 'CASH_IN' : 'CASH_OUT',
      entityType: 'CashMovement',
      entityId: row.id,
      afterJson: { amount, reason },
    });
    return row;
  }

  async expectedCash(tenantId: string, shiftId: string) {
    const shift = await this.prisma.shift.findFirstOrThrow({
      where: { id: shiftId, tenantId },
    });
    const payments = await this.prisma.payment.findMany({
      where: {
        tenantId,
        shiftId,
        method: 'CASH',
        status: 'PAID',
        order: { status: { in: ['PAID', 'VOIDED', 'REFUNDED'] } },
      },
    });
    const moves = await this.prisma.cashMovement.findMany({
      where: { tenantId, shiftId },
    });
    const cashInSales = payments.reduce((s, p) => s + toNumber(p.amount), 0);
    const cashIn = moves.filter((m) => m.type === 'IN').reduce((s, m) => s + toNumber(m.amount), 0);
    const cashOut = moves.filter((m) => m.type === 'OUT').reduce((s, m) => s + toNumber(m.amount), 0);
    return toNumber(shift.openingCash) + cashInSales + cashIn - cashOut;
  }

  async close(
    user: AuthUser,
    shiftId: string,
    counts: { denomination: number; quantity: number }[],
    pendingOfflineCount = 0,
    managerPin?: string,
  ) {
    const shift = await this.getOwned(user, shiftId);
    const closed = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM shifts WHERE id = ${shiftId} AND tenant_id = ${user.tenantId} FOR UPDATE`;
      const locked = await tx.shift.findFirstOrThrow({ where: { id: shiftId, tenantId: user.tenantId } });
      if (locked.status === 'CLOSED' || shift.status === 'CLOSED') {
        throw new BadRequestException('Ca đã đóng và bị khoá');
      }
      const openOrders = await tx.order.count({
        where: {
          tenantId: user.tenantId,
          shiftId,
          status: { in: ['OPEN', 'HELD'] },
          pendingPeriodReview: false,
        },
      });
      if (openOrders > 0) {
        throw new BadRequestException('Không đóng ca khi còn bill mở hoặc đơn treo');
      }
      if (pendingOfflineCount > 0) {
        throw new BadRequestException('Không đóng ca khi còn bill offline chưa đồng bộ');
      }
      const counted = counts.reduce((s, c) => s + c.denomination * c.quantity, 0);
      const expected = await this.expectedCash(user.tenantId, shiftId);
      const difference = counted - expected;
      const over = Math.abs(difference) > SHIFT_DIFF_THRESHOLD;
      let approvedById: string | null = null;
      if (over) {
        if (!managerPin) {
          throw new ForbiddenException('Chênh lệch vượt ngưỡng, cần quản lý duyệt');
        }
        const manager = await this.verifyManagerPin(user.tenantId, shift.branchId, managerPin);
        approvedById = manager.id;
      }
      await tx.cashCount.deleteMany({
        where: { tenantId: user.tenantId, shiftId },
      });
      if (counts.length) {
        await tx.cashCount.createMany({
          data: counts.map((c) => ({
            tenantId: user.tenantId,
            shiftId,
            denomination: c.denomination,
            quantity: c.quantity,
          })),
        });
      }
      return tx.shift.update({
        where: { id: shiftId },
        data: {
          status: 'CLOSED',
          closedById: user.sub,
          closedAt: new Date(),
          expectedCash: toDecimal(expected),
          countedCash: toDecimal(counted),
          difference: toDecimal(difference),
          approvedById,
        },
      });
    });
    await this.audit.append({
      tenantId: user.tenantId,
      branchId: shift.branchId,
      actorId: user.sub,
      action: 'SHIFT_CLOSE',
      entityType: 'Shift',
      entityId: shiftId,
      afterJson: {
        expected: toNumber(closed.expectedCash),
        counted: toNumber(closed.countedCash),
        difference: toNumber(closed.difference),
        approvedById: closed.approvedById,
      },
    });
    return closed;
  }

  async adjust(user: AuthUser, shiftId: string, amount: number, reason: string) {
    if (!SHIFT_APPROVE_ROLES.includes(user.roleCode)) {
      throw new ForbiddenException('Chỉ quản lý được tạo phiếu điều chỉnh ca');
    }
    const shift = await this.getOwned(user, shiftId);
    if (shift.status !== 'CLOSED') {
      throw new BadRequestException('Chỉ điều chỉnh ca đã đóng bằng phiếu điều chỉnh');
    }
    const row = await this.prisma.shiftAdjustment.create({
      data: {
        tenantId: user.tenantId,
        shiftId,
        amount: toDecimal(amount),
        reason,
        createdBy: user.sub,
      },
    });
    await this.audit.append({
      tenantId: user.tenantId,
      branchId: shift.branchId,
      actorId: user.sub,
      action: 'SHIFT_ADJUST',
      entityType: 'ShiftAdjustment',
      entityId: row.id,
      afterJson: { amount, reason },
    });
    return row;
  }

  async getOwned(user: AuthUser, shiftId: string) {
    const shift = await this.prisma.shift.findFirst({
      where: { id: shiftId, tenantId: user.tenantId },
    });
    if (!shift) throw new NotFoundException('Không tìm thấy ca');
    assertBranchAccess(user, shift.branchId);
    return shift;
  }

  async verifyManagerPin(tenantId: string, branchId: string, pin: string) {
    return this.auth.verifyManagerPinLimited(tenantId, branchId, pin);
  }
}
