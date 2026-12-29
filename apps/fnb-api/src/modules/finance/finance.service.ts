import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CashAccountType, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../core/audit/audit.service';
import { AuthUser, CHAIN_PNL_ROLES } from '../../common/types';
import { assertBranchAccess, scopedBranchIds } from '../../common/branch-scope';
import { accountingPeriodOf, assertPeriodOpenForBranch } from '../../common/accounting-period';
import { toNumber } from '../../common/money';
import { toCsv, toExcelXml } from '../../common/export-safe';
import { HrmService } from '../hrm/hrm.service';
import { excludeSplitBillChildrenWhere } from '../../common/revenue-scope';

const DEFAULT_CATEGORIES: Array<{
  name: string;
  type: 'INCOME' | 'EXPENSE';
  pnlLine: 'OTHER' | 'COGS' | 'LABOR' | 'OPEX';
}> = [
  { name: 'Doanh thu khác', type: 'INCOME', pnlLine: 'OTHER' },
  { name: 'Giá vốn', type: 'EXPENSE', pnlLine: 'COGS' },
  { name: 'Nhân sự', type: 'EXPENSE', pnlLine: 'LABOR' },
  { name: 'Mặt bằng', type: 'EXPENSE', pnlLine: 'OPEX' },
  { name: 'Điện nước', type: 'EXPENSE', pnlLine: 'OPEX' },
  { name: 'Marketing', type: 'EXPENSE', pnlLine: 'OPEX' },
  { name: 'Sửa chữa', type: 'EXPENSE', pnlLine: 'OPEX' },
  { name: 'Khấu hao', type: 'EXPENSE', pnlLine: 'OPEX' },
  { name: 'Khác', type: 'EXPENSE', pnlLine: 'OPEX' },
];

const PNL_LABELS = [
  'Doanh thu gộp',
  'Giảm trừ doanh thu',
  'Doanh thu thuần',
  'Giá vốn hàng bán',
  'Lợi nhuận gộp',
  'Chi phí nhân sự',
  'Lợi nhuận sau Prime Cost',
  'Chi phí vận hành',
  'Thu nhập / chi phí khác',
  'Lợi nhuận ròng',
];

@Injectable()
export class FinanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly hrm: HrmService,
  ) {}

  periodOf(date: Date | string) {
    const d = typeof date === 'string' ? new Date(date) : date;
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  }

  async periodOfBranch(tenantId: string, branchId: string, date: Date | string) {
    return accountingPeriodOf(this.prisma, tenantId, branchId, date);
  }

  async assertPeriodOpen(tenantId: string, date: Date | string, branchId?: string) {
    if (branchId) {
      await assertPeriodOpenForBranch(this.prisma, tenantId, branchId, date);
      return;
    }
    const period = this.periodOf(date);
    const locked = await this.prisma.accountingPeriod.findFirst({
      where: { tenantId, period, status: 'CLOSED' },
    });
    if (locked) throw new BadRequestException('Kỳ kế toán đã khoá, không ghi lùi ngày');
  }

  async ensureDefaults(tenantId: string) {
    const count = await this.prisma.financeCategory.count({ where: { tenantId } });
    if (count === 0) {
      await this.prisma.financeCategory.createMany({
        data: DEFAULT_CATEGORIES.map((c) => ({ tenantId, ...c })),
      });
    }
    const branches = await this.prisma.branch.findMany({ where: { tenantId, status: 'ACTIVE' } });
    for (const branch of branches) {
      for (const type of ['CASH', 'BANK', 'QR'] as CashAccountType[]) {
        await this.prisma.cashAccount.upsert({
          where: { tenantId_branchId_type: { tenantId, branchId: branch.id, type } },
          update: {},
          create: {
            tenantId,
            branchId: branch.id,
            type,
            name: type === 'CASH' ? 'Tiền mặt' : type === 'BANK' ? 'Ngân hàng' : 'Ví QR',
          },
        });
      }
    }
  }

  async listCategories(user: AuthUser) {
    await this.ensureDefaults(user.tenantId);
    return this.prisma.financeCategory.findMany({
      where: { tenantId: user.tenantId },
      orderBy: { name: 'asc' },
    });
  }

  async createCategory(
    user: AuthUser,
    dto: { name: string; type: 'INCOME' | 'EXPENSE'; pnlLine: 'OTHER' | 'COGS' | 'LABOR' | 'OPEX' | 'GROSS' | 'DEDUCTION'; parentId?: string },
  ) {
    return this.prisma.financeCategory.create({
      data: { tenantId: user.tenantId, ...dto },
    });
  }

  async updateCategory(user: AuthUser, id: string, dto: { name?: string; isActive?: boolean }) {
    const row = await this.prisma.financeCategory.findFirst({ where: { id, tenantId: user.tenantId } });
    if (!row) throw new NotFoundException('Không tìm thấy khoản mục');
    return this.prisma.financeCategory.update({ where: { id }, data: dto });
  }

  async deleteCategory(user: AuthUser, id: string) {
    const used = await this.prisma.cashbookEntry.count({ where: { tenantId: user.tenantId, categoryId: id } });
    if (used > 0) throw new BadRequestException('Khoản mục đã dùng chỉ được ngừng, không xoá');
    const row = await this.prisma.financeCategory.findFirst({ where: { id, tenantId: user.tenantId } });
    if (!row) throw new NotFoundException('Không tìm thấy khoản mục');
    await this.prisma.financeCategory.delete({ where: { id } });
    return { ok: true };
  }

  private async cashAccount(tenantId: string, branchId: string, type: CashAccountType) {
    await this.ensureDefaults(tenantId);
    const acc = await this.prisma.cashAccount.findFirst({ where: { tenantId, branchId, type } });
    if (!acc) throw new BadRequestException('Chưa có quỹ tiền');
    return acc;
  }

  async listCashbook(user: AuthUser, query: { branchId?: string; period?: string; source?: string }) {
    if (query.branchId) assertBranchAccess(user, query.branchId);
    const ids = scopedBranchIds(user);
    return this.prisma.cashbookEntry.findMany({
      where: {
        tenantId: user.tenantId,
        ...(query.branchId ? { branchId: query.branchId } : ids ? { branchId: { in: ids } } : {}),
        ...(query.period ? { period: query.period } : {}),
        ...(query.source ? { source: query.source } : {}),
      },
      include: { category: true, cashAccount: true },
      orderBy: { occurredAt: 'desc' },
    });
  }

  async createCashbook(
    user: AuthUser,
    dto: {
      branchId: string;
      categoryId: string;
      direction: 'IN' | 'OUT';
      amount: number;
      occurredAt: string;
      note?: string;
      attachmentUrl?: string;
      cashAccountType?: CashAccountType;
    },
  ) {
    assertBranchAccess(user, dto.branchId);
    if (!(dto.amount > 0)) throw new BadRequestException('Số tiền phải dương');
    await this.assertPeriodOpen(user.tenantId, dto.occurredAt, dto.branchId);
    const category = await this.prisma.financeCategory.findFirst({
      where: { id: dto.categoryId, tenantId: user.tenantId, isActive: true },
    });
    if (!category) throw new BadRequestException('Khoản mục không hợp lệ');
    const account = await this.cashAccount(user.tenantId, dto.branchId, dto.cashAccountType ?? 'CASH');
    const created = await this.prisma.cashbookEntry.create({
      data: {
        tenantId: user.tenantId,
        branchId: dto.branchId,
        cashAccountId: account.id,
        categoryId: category.id,
        direction: dto.direction,
        amount: dto.amount,
        occurredAt: new Date(dto.occurredAt),
        note: dto.note,
        attachmentUrl: dto.attachmentUrl,
        period: await this.periodOfBranch(user.tenantId, dto.branchId, dto.occurredAt),
        createdById: user.sub,
      },
    });
    await this.audit.append({
      tenantId: user.tenantId,
      branchId: dto.branchId,
      actorId: user.sub,
      action: 'CASHBOOK_CREATE',
      entityType: 'CashbookEntry',
      entityId: created.id,
    });
    return created;
  }

  async updateCashbook(user: AuthUser, id: string, dto: { amount?: number; note?: string }) {
    const row = await this.prisma.cashbookEntry.findFirst({ where: { id, tenantId: user.tenantId } });
    if (!row) throw new NotFoundException('Không tìm thấy phiếu');
    assertBranchAccess(user, row.branchId);
    if (row.status !== 'DRAFT') throw new BadRequestException('Phiếu đã duyệt không được sửa');
    await this.assertPeriodOpen(user.tenantId, row.occurredAt, row.branchId);
    return this.prisma.cashbookEntry.update({ where: { id }, data: dto });
  }

  async approveCashbook(user: AuthUser, id: string) {
    const row = await this.prisma.cashbookEntry.findFirst({ where: { id, tenantId: user.tenantId } });
    if (!row) throw new NotFoundException('Không tìm thấy phiếu');
    assertBranchAccess(user, row.branchId);
    if (row.status !== 'DRAFT') throw new BadRequestException('Phiếu không ở trạng thái nháp');
    await this.assertPeriodOpen(user.tenantId, row.occurredAt, row.branchId);
    const signed = row.direction === 'IN' ? toNumber(row.amount) : -toNumber(row.amount);
    const updated = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.cashbookEntry.updateMany({
        where: { id, tenantId: user.tenantId, status: 'DRAFT' },
        data: { status: 'APPROVED', approvedById: user.sub },
      });
      if (claimed.count === 0) throw new BadRequestException('Phiếu không ở trạng thái nháp');
      await tx.cashAccount.update({
        where: { id: row.cashAccountId },
        data: { balance: { increment: signed } },
      });
      return tx.cashbookEntry.findFirstOrThrow({ where: { id } });
    });
    await this.audit.append({
      tenantId: user.tenantId,
      branchId: row.branchId,
      actorId: user.sub,
      action: 'CASHBOOK_APPROVE',
      entityType: 'CashbookEntry',
      entityId: id,
    });
    return updated;
  }

  async reverseCashbook(user: AuthUser, id: string, reason: string, occurredAt?: string) {
    const row = await this.prisma.cashbookEntry.findFirst({ where: { id, tenantId: user.tenantId } });
    if (!row) throw new NotFoundException('Không tìm thấy phiếu');
    assertBranchAccess(user, row.branchId);
    if (row.status !== 'APPROVED') throw new BadRequestException('Chỉ đảo phiếu đã duyệt');
    const when = occurredAt ? new Date(occurredAt) : new Date();
    await this.assertPeriodOpen(user.tenantId, when, row.branchId);
    const reversalPeriod = await this.periodOfBranch(user.tenantId, row.branchId, when);
    const reversal = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.cashbookEntry.updateMany({
        where: { id, tenantId: user.tenantId, status: 'APPROVED' },
        data: { status: 'REVERSED' },
      });
      if (claimed.count === 0) throw new BadRequestException('Chỉ đảo phiếu đã duyệt');
      const created = await tx.cashbookEntry.create({
        data: {
          tenantId: row.tenantId,
          branchId: row.branchId,
          cashAccountId: row.cashAccountId,
          categoryId: row.categoryId,
          direction: row.direction === 'IN' ? 'OUT' : 'IN',
          amount: row.amount,
          occurredAt: when,
          status: 'APPROVED',
          note: reason,
          source: 'REVERSAL',
          period: reversalPeriod,
          createdById: user.sub,
          approvedById: user.sub,
        },
      });
      await tx.cashbookEntry.update({
        where: { id },
        data: { reversedById: created.id },
      });
      const signed = created.direction === 'IN' ? toNumber(created.amount) : -toNumber(created.amount);
      await tx.cashAccount.update({
        where: { id: row.cashAccountId },
        data: { balance: { increment: signed } },
      });
      return created;
    });
    await this.audit.append({
      tenantId: user.tenantId,
      branchId: row.branchId,
      actorId: user.sub,
      action: 'CASHBOOK_REVERSE',
      entityType: 'CashbookEntry',
      entityId: id,
      afterJson: { reversalId: reversal.id, reason },
    });
    return reversal;
  }

  async listCashAccounts(user: AuthUser, branchId?: string) {
    await this.ensureDefaults(user.tenantId);
    if (branchId) assertBranchAccess(user, branchId);
    const ids = scopedBranchIds(user);
    return this.prisma.cashAccount.findMany({
      where: {
        tenantId: user.tenantId,
        ...(branchId ? { branchId } : ids ? { branchId: { in: ids } } : {}),
      },
      orderBy: [{ branchId: 'asc' }, { type: 'asc' }],
    });
  }

  async depositCash(user: AuthUser, dto: { branchId: string; amount: number }) {
    assertBranchAccess(user, dto.branchId);
    if (!(dto.amount > 0)) throw new BadRequestException('Số tiền phải dương');
    await this.assertPeriodOpen(user.tenantId, new Date(), dto.branchId);
    await this.ensureDefaults(user.tenantId);
    const cash = await this.cashAccount(user.tenantId, dto.branchId, 'CASH');
    const bank = await this.cashAccount(user.tenantId, dto.branchId, 'BANK');
    const category =
      (await this.prisma.financeCategory.findFirst({ where: { tenantId: user.tenantId, name: 'Khác' } })) ||
      (await this.prisma.financeCategory.findFirstOrThrow({ where: { tenantId: user.tenantId } }));
    const period = await this.periodOfBranch(user.tenantId, dto.branchId, new Date());
    await this.prisma.$transaction(async (tx) => {
      await tx.cashAccount.update({ where: { id: cash.id }, data: { balance: { decrement: dto.amount } } });
      await tx.cashAccount.update({ where: { id: bank.id }, data: { balance: { increment: dto.amount } } });
      await tx.cashbookEntry.create({
        data: {
          tenantId: user.tenantId,
          branchId: dto.branchId,
          cashAccountId: cash.id,
          categoryId: category.id,
          direction: 'OUT',
          amount: dto.amount,
          occurredAt: new Date(),
          status: 'APPROVED',
          note: 'Nộp tiền mặt vào ngân hàng',
          source: 'TRANSFER',
          period,
          createdById: user.sub,
          approvedById: user.sub,
        },
      });
      await tx.cashbookEntry.create({
        data: {
          tenantId: user.tenantId,
          branchId: dto.branchId,
          cashAccountId: bank.id,
          categoryId: category.id,
          direction: 'IN',
          amount: dto.amount,
          occurredAt: new Date(),
          status: 'APPROVED',
          note: 'Nộp tiền mặt vào ngân hàng',
          source: 'TRANSFER',
          period,
          createdById: user.sub,
          approvedById: user.sub,
        },
      });
    });
    return this.listCashAccounts(user, dto.branchId);
  }

  async listFixedCosts(user: AuthUser) {
    return this.prisma.fixedCost.findMany({
      where: { tenantId: user.tenantId },
      include: { category: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  async createFixedCost(
    user: AuthUser,
    dto: {
      name: string;
      amount: number;
      frequency?: string;
      allocationMethod: 'REVENUE' | 'FIXED_RATIO';
      ratios?: Array<{ branchId: string; ratio: number }>;
      branchId?: string;
      startPeriod: string;
      categoryId?: string;
    },
  ) {
    await this.ensureDefaults(user.tenantId);
    const category =
      (dto.categoryId &&
        (await this.prisma.financeCategory.findFirst({ where: { id: dto.categoryId, tenantId: user.tenantId } }))) ||
      (await this.prisma.financeCategory.findFirst({ where: { tenantId: user.tenantId, name: 'Mặt bằng' } }));
    if (!category) throw new BadRequestException('Chưa có khoản mục mặt bằng');
    return this.prisma.fixedCost.create({
      data: {
        tenantId: user.tenantId,
        branchId: dto.branchId,
        categoryId: category.id,
        name: dto.name,
        amount: dto.amount,
        frequency: dto.frequency ?? 'MONTHLY',
        allocationMethod: dto.allocationMethod,
        ratiosJson: dto.ratios ?? Prisma.JsonNull,
        startPeriod: dto.startPeriod,
      },
    });
  }

  async generateFixedCosts(user: AuthUser, period: string) {
    await this.assertPeriodOpen(user.tenantId, `${period}-01`);
    await this.ensureDefaults(user.tenantId);
    const costs = await this.prisma.fixedCost.findMany({
      where: {
        tenantId: user.tenantId,
        isActive: true,
        startPeriod: { lte: period },
        OR: [{ endPeriod: null }, { endPeriod: { gte: period } }],
      },
    });
    let created = 0;
    const branches = await this.prisma.branch.findMany({ where: { tenantId: user.tenantId, status: 'ACTIVE' } });
    for (const cost of costs) {
      const existing = await this.prisma.cashbookEntry.count({
        where: { tenantId: user.tenantId, source: 'FIXED_COST', period, note: cost.id },
      });
      if (existing > 0) continue;
      const allocations: Array<{ branchId: string; amount: number }> = [];
      if (cost.branchId) {
        allocations.push({ branchId: cost.branchId, amount: toNumber(cost.amount) });
      } else if (cost.allocationMethod === 'FIXED_RATIO') {
        const ratios = (cost.ratiosJson as Array<{ branchId: string; ratio: number }> | null) ?? [];
        for (const row of ratios) allocations.push({ branchId: row.branchId, amount: Math.round(toNumber(cost.amount) * row.ratio) });
      } else {
        const revenues = await Promise.all(
          branches.map(async (b) => ({
            branchId: b.id,
            revenue: await this.branchRevenue(user.tenantId, b.id, period),
          })),
        );
        const total = revenues.reduce((s, r) => s + r.revenue, 0) || 1;
        for (const row of revenues) {
          allocations.push({ branchId: row.branchId, amount: Math.round((toNumber(cost.amount) * row.revenue) / total) });
        }
      }
      for (const alloc of allocations) {
        const account = await this.cashAccount(user.tenantId, alloc.branchId, 'BANK');
        await this.prisma.cashbookEntry.create({
          data: {
            tenantId: user.tenantId,
            branchId: alloc.branchId,
            cashAccountId: account.id,
            categoryId: cost.categoryId,
            direction: 'OUT',
            amount: alloc.amount,
            occurredAt: new Date(`${period}-01T00:00:00.000Z`),
            status: 'DRAFT',
            note: cost.id,
            source: 'FIXED_COST',
            period,
            createdById: user.sub,
          },
        });
        created += 1;
      }
    }
    return { created, period };
  }

  private async branchRevenue(tenantId: string, branchId: string, period: string) {
    const from = new Date(`${period}-01T00:00:00.000Z`);
    const to = new Date(from);
    to.setUTCMonth(to.getUTCMonth() + 1);
    const orders = await this.prisma.order.findMany({
      where: {
        tenantId,
        branchId,
        ...excludeSplitBillChildrenWhere,
        status: { in: ['PAID', 'REFUNDED'] },
        paidAt: { gte: from, lt: to },
      },
    });
    return orders.reduce((s, o) => s + toNumber(o.grandTotal) - toNumber(o.refundedTotal), 0);
  }

  async listSuppliers(user: AuthUser) {
    return this.prisma.supplier.findMany({ where: { tenantId: user.tenantId }, orderBy: { name: 'asc' } });
  }

  async createSupplier(user: AuthUser, dto: { name: string; phone?: string }) {
    return this.prisma.supplier.create({ data: { tenantId: user.tenantId, name: dto.name, phone: dto.phone } });
  }

  async listPayables(user: AuthUser) {
    const rows = await this.prisma.supplierPayable.findMany({
      where: { tenantId: user.tenantId },
      include: { supplier: true, payments: true },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((r) => ({
      ...r,
      remaining: toNumber(r.amount) - toNumber(r.paidAmount),
      ageDays: Math.floor((Date.now() - r.createdAt.getTime()) / 86400000),
    }));
  }

  async payPayable(
    user: AuthUser,
    id: string,
    dto: { amount: number; cashAccountType?: CashAccountType; idempotencyKey?: string; occurredAt?: string },
  ) {
    if (!dto.idempotencyKey) throw new BadRequestException('Thiếu idempotencyKey');
    const accountType = dto.cashAccountType ?? 'BANK';
    const replay = await this.prisma.payablePayment.findFirst({
      where: { tenantId: user.tenantId, idempotencyKey: dto.idempotencyKey },
    });
    if (replay) {
      if (
        replay.payableId !== id ||
        toNumber(replay.amount) !== dto.amount ||
        (replay.cashAccountType ?? 'BANK') !== accountType
      ) {
        throw new BadRequestException('idempotencyKey đã dùng với nội dung khác');
      }
      return this.listPayables(user);
    }
    const row = await this.prisma.supplierPayable.findFirst({ where: { id, tenantId: user.tenantId } });
    if (!row) throw new NotFoundException('Không tìm thấy công nợ');
    const occurredAt = dto.occurredAt ? new Date(dto.occurredAt) : new Date();
    const doc = await this.prisma.stockDoc.findFirst({ where: { id: row.stockDocId, tenantId: user.tenantId } });
    if (!doc) throw new BadRequestException('Không tìm thấy phiếu nhập của công nợ');
    assertBranchAccess(user, doc.branchId);
    await this.assertPeriodOpen(user.tenantId, occurredAt, doc.branchId);
    const account = await this.cashAccount(user.tenantId, doc.branchId, accountType);
    await this.ensureDefaults(user.tenantId);
    const category =
      (await this.prisma.financeCategory.findFirst({ where: { tenantId: user.tenantId, name: 'Giá vốn' } })) ??
      (await this.prisma.financeCategory.findFirst({ where: { tenantId: user.tenantId, type: 'EXPENSE' } }));
    if (!category) throw new BadRequestException('Chưa có khoản mục chi');
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM supplier_payables WHERE id = ${id} FOR UPDATE`;
        const locked = await tx.supplierPayable.findFirstOrThrow({ where: { id, tenantId: user.tenantId } });
        const remaining = toNumber(locked.amount) - toNumber(locked.paidAmount);
        if (dto.amount <= 0 || dto.amount > remaining) throw new BadRequestException('Số tiền thanh toán không hợp lệ');
        const entry = await tx.cashbookEntry.create({
          data: {
            tenantId: user.tenantId,
            branchId: doc.branchId,
            cashAccountId: account.id,
            categoryId: category.id,
            direction: 'OUT',
            amount: dto.amount,
            occurredAt,
            status: 'APPROVED',
            source: 'PAYABLE',
            period: await this.periodOfBranch(user.tenantId, doc.branchId, occurredAt),
            note: row.id,
            createdById: user.sub,
            approvedById: user.sub,
          },
        });
        await tx.cashAccount.update({
          where: { id: account.id },
          data: { balance: { decrement: dto.amount } },
        });
        await tx.payablePayment.create({
          data: {
            tenantId: user.tenantId,
            payableId: id,
            amount: dto.amount,
            createdById: user.sub,
            cashAccountType: accountType,
            cashbookEntryId: entry.id,
            idempotencyKey: dto.idempotencyKey,
            paidAt: occurredAt,
          },
        });
        await tx.supplierPayable.update({
          where: { id },
          data: { paidAmount: { increment: dto.amount } },
        });
      });
    } catch (err) {
      const again = await this.prisma.payablePayment.findFirst({
        where: { tenantId: user.tenantId, idempotencyKey: dto.idempotencyKey },
      });
      if (again) {
        if (
          again.payableId !== id ||
          toNumber(again.amount) !== dto.amount ||
          (again.cashAccountType ?? 'BANK') !== accountType
        ) {
          throw new BadRequestException('idempotencyKey đã dùng với nội dung khác');
        }
        return this.listPayables(user);
      }
      throw err;
    }
    await this.audit.append({
      tenantId: user.tenantId,
      branchId: doc.branchId,
      actorId: user.sub,
      action: 'PAYABLE_PAY',
      entityType: 'SupplierPayable',
      entityId: id,
      afterJson: { amount: dto.amount, cashAccountType: accountType },
    });
    return this.listPayables(user);
  }

  async reversePayablePayment(user: AuthUser, payableId: string, paymentId: string, reason: string) {
    const payment = await this.prisma.payablePayment.findFirst({
      where: { id: paymentId, payableId, tenantId: user.tenantId },
    });
    if (!payment) throw new NotFoundException('Không tìm thấy lần thanh toán');
    const payable = await this.prisma.supplierPayable.findFirst({ where: { id: payableId, tenantId: user.tenantId } });
    if (!payable) throw new NotFoundException('Không tìm thấy công nợ');
    const doc = await this.prisma.stockDoc.findFirst({ where: { id: payable.stockDocId, tenantId: user.tenantId } });
    if (!doc) throw new BadRequestException('Không tìm thấy phiếu nhập của công nợ');
    assertBranchAccess(user, doc.branchId);
    await this.assertPeriodOpen(user.tenantId, new Date(), doc.branchId);
    await this.assertPeriodOpen(user.tenantId, payment.paidAt, doc.branchId);
    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.payablePayment.updateMany({
        where: { id: payment.id, tenantId: user.tenantId, reversedAt: null },
        data: { reversedAt: new Date() },
      });
      if (claimed.count === 0) throw new BadRequestException('Lần thanh toán đã đảo');
      if (payment.cashbookEntryId) {
        const entry = await tx.cashbookEntry.findFirst({ where: { id: payment.cashbookEntryId, tenantId: user.tenantId } });
        if (entry && entry.status === 'APPROVED') {
          await tx.cashbookEntry.update({ where: { id: entry.id }, data: { status: 'REVERSED' } });
          await tx.cashAccount.update({
            where: { id: entry.cashAccountId },
            data: { balance: { increment: toNumber(entry.amount) } },
          });
        }
      }
      await tx.supplierPayable.update({
        where: { id: payableId },
        data: { paidAmount: { decrement: payment.amount } },
      });
    });
    await this.audit.append({
      tenantId: user.tenantId,
      actorId: user.sub,
      action: 'PAYABLE_REVERSE',
      entityType: 'SupplierPayable',
      entityId: payableId,
      afterJson: { paymentId, reason },
    });
    return this.listPayables(user);
  }

  async listUnpostedPayablePayments(user: AuthUser) {
    return this.prisma.payablePayment.findMany({
      where: { tenantId: user.tenantId, cashbookEntryId: null, reversedAt: null },
      include: { payable: true },
    });
  }

  async cashFlow(user: AuthUser, branchId: string | undefined, from: string, to: string) {
    if (branchId) assertBranchAccess(user, branchId);
    const ids = scopedBranchIds(user);
    const entries = await this.prisma.cashbookEntry.findMany({
      where: {
        tenantId: user.tenantId,
        status: 'APPROVED',
        occurredAt: { gte: new Date(`${from}T00:00:00.000Z`), lte: new Date(`${to}T23:59:59.999Z`) },
        ...(branchId ? { branchId } : ids ? { branchId: { in: ids } } : {}),
      },
    });
    const inflows = entries.filter((e) => e.direction === 'IN').reduce((s, e) => s + toNumber(e.amount), 0);
    const outflows = entries.filter((e) => e.direction === 'OUT').reduce((s, e) => s + toNumber(e.amount), 0);
    return { inflows, outflows, net: inflows - outflows, entries };
  }

  async lockPeriod(user: AuthUser, period: string) {
    const branches = await this.prisma.branch.findMany({ where: { tenantId: user.tenantId } });
    for (const branch of branches) {
      const pnl = await this.branchPnl(user, branch.id, `${period}-01`, `${period}-31`);
      await this.prisma.pnlSnapshot.deleteMany({ where: { tenantId: user.tenantId, branchId: branch.id, period } });
      await this.prisma.pnlSnapshot.createMany({
        data: pnl.lines.map((line, idx) => ({
          tenantId: user.tenantId,
          branchId: branch.id,
          period,
          lineCode: String(idx + 1),
          amount: line.amount,
          isProvisional: pnl.laborProvisional,
        })),
      });
    }
    const row = await this.prisma.accountingPeriod.upsert({
      where: { tenantId_period: { tenantId: user.tenantId, period } },
      update: { status: 'CLOSED', closedBy: user.sub, closedAt: new Date() },
      create: { tenantId: user.tenantId, period, status: 'CLOSED', closedBy: user.sub, closedAt: new Date() },
    });
    await this.audit.append({
      tenantId: user.tenantId,
      actorId: user.sub,
      action: 'PERIOD_LOCK',
      entityType: 'AccountingPeriod',
      entityId: row.id,
      afterJson: { period },
    });
    return row;
  }

  async unlockPeriod(user: AuthUser, period: string) {
    if (user.roleCode !== 'OWNER') throw new ForbiddenException('Chỉ chủ quán được mở lại kỳ');
    const row = await this.prisma.accountingPeriod.findFirst({ where: { tenantId: user.tenantId, period } });
    if (!row) throw new NotFoundException('Không tìm thấy kỳ');
    const updated = await this.prisma.accountingPeriod.update({
      where: { id: row.id },
      data: { status: 'OPEN', closedBy: null, closedAt: null },
    });
    await this.audit.append({
      tenantId: user.tenantId,
      actorId: user.sub,
      action: 'PERIOD_UNLOCK',
      entityType: 'AccountingPeriod',
      entityId: row.id,
      afterJson: { period },
    });
    return updated;
  }

  async listPeriods(user: AuthUser) {
    return this.prisma.accountingPeriod.findMany({ where: { tenantId: user.tenantId }, orderBy: { period: 'desc' } });
  }

  async branchPnl(user: AuthUser, branchId: string, from: string, to: string) {
    assertBranchAccess(user, branchId);
    return this.computePnl(user.tenantId, [branchId], from, to);
  }

  async chainPnl(user: AuthUser, from: string, to: string) {
    if (!CHAIN_PNL_ROLES.includes(user.roleCode)) {
      throw new ForbiddenException('Không được xem P&L toàn chuỗi');
    }
    const branches = await this.prisma.branch.findMany({ where: { tenantId: user.tenantId, status: 'ACTIVE' } });
    const parts = [];
    for (const branch of branches) {
      parts.push({ branchId: branch.id, name: branch.name, ...(await this.computePnl(user.tenantId, [branch.id], from, to)) });
    }
    const total = await this.computePnl(
      user.tenantId,
      branches.map((b) => b.id),
      from,
      to,
    );
    return {
      ...total,
      branches: parts
        .map((p) => ({
          branchId: p.branchId,
          name: p.name,
          netProfit: p.lines[9].amount,
          marginPct: p.lines[2].amount ? (p.lines[9].amount / p.lines[2].amount) * 100 : 0,
        }))
        .sort((a, b) => b.netProfit - a.netProfit),
    };
  }

  private async provisionalLabor(tenantId: string, branchIds: string[], from: string, to: string) {
    const logs = await this.prisma.attendanceLog.findMany({
      where: {
        tenantId,
        branchId: { in: branchIds },
        punchedAt: { gte: new Date(`${from}T00:00:00.000Z`), lte: new Date(`${to}T23:59:59.999Z`) },
      },
    });
    const byEmp = new Map<string, typeof logs>();
    for (const log of logs) {
      const list = byEmp.get(log.employeeId) ?? [];
      list.push(log);
      byEmp.set(log.employeeId, list);
    }
    let total = 0;
    for (const [employeeId, empLogs] of byEmp) {
      const profile = await this.prisma.employeeProfile.findUnique({ where: { employeeId } });
      if (!profile) continue;
      const ins = empLogs.filter((l) => l.direction === 'IN').length;
      const outs = empLogs.filter((l) => l.direction === 'OUT').length;
      const shifts = Math.min(ins, outs);
      if (profile.payType === 'SHIFT') total += shifts * toNumber(profile.shiftRate);
      else if (profile.payType === 'MONTHLY') total += toNumber(profile.monthlyRate);
      else total += shifts * 4 * toNumber(profile.hourlyRate);
      total += toNumber(profile.allowance);
    }
    return total;
  }

  private async computePnl(tenantId: string, branchIds: string[], from: string, to: string) {
    const fromDt = new Date(`${from}T00:00:00.000Z`);
    const toDt = new Date(`${to}T23:59:59.999Z`);
    const orders = await this.prisma.order.findMany({
      where: {
        tenantId,
        branchId: { in: branchIds },
        ...excludeSplitBillChildrenWhere,
        status: { in: ['PAID', 'REFUNDED'] },
        paidAt: { gte: fromDt, lte: toDt },
      },
      include: { lines: true },
    });
    const refunds = await this.prisma.orderVoidRefund.findMany({
      where: {
        tenantId,
        type: 'REFUND',
        order: { branchId: { in: branchIds } },
        approvedAt: { gte: fromDt, lte: toDt },
      },
      include: { order: true },
    });
    const gross = orders.reduce((s, o) => s + toNumber(o.subtotal), 0);
    const refundNet = refunds.reduce((s, r) => {
      const grand = toNumber(r.order.grandTotal) || 1;
      const base = toNumber(r.order.subtotal) - toNumber(r.order.discountTotal);
      return s + Math.round((toNumber(r.amount) * base) / grand);
    }, 0);
    const deductions = orders.reduce((s, o) => s + toNumber(o.discountTotal), 0) + refundNet;
    const net = gross - deductions;
    const cogs = orders.reduce((s, o) => s + o.lines.reduce((ls, l) => ls + toNumber(l.costTotal), 0), 0);
    const lockedLabor = await this.prisma.payrollRun.findMany({
      where: {
        tenantId,
        branchId: { in: branchIds },
        status: 'LOCKED',
        period: from.slice(0, 7),
      },
    });
    const period = from.slice(0, 7);
    const lastDay = new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5, 7)), 0)).getUTCDate();
    const fullMonth = from === `${period}-01` && to === `${period}-${String(lastDay).padStart(2, '0')}`;
    let labor = 0;
    let laborProvisional = true;
    if (lockedLabor.length && fullMonth) {
      labor = lockedLabor.reduce((s, r) => s + toNumber(r.laborCost), 0);
      laborProvisional = false;
    } else {
      labor = await this.hrm.laborForBranches(tenantId, branchIds, from, to);
    }
    const entries = await this.prisma.cashbookEntry.findMany({
      where: {
        tenantId,
        branchId: { in: branchIds },
        status: { in: ['APPROVED', 'REVERSED'] },
        occurredAt: { gte: fromDt, lte: toDt },
      },
      include: { category: true },
    });
    const signed = (e: (typeof entries)[number]) => {
      const amount = toNumber(e.amount);
      const sign = e.direction === 'OUT' ? 1 : -1;
      return sign * amount;
    };
    const opex = entries
      .filter((e) => e.category.pnlLine === 'OPEX' && e.source !== 'TRANSFER')
      .reduce((s, e) => s + signed(e), 0);
    const other = entries
      .filter((e) => e.category.pnlLine === 'OTHER' && e.source !== 'TRANSFER')
      .reduce((s, e) => s + (e.direction === 'IN' ? toNumber(e.amount) : -toNumber(e.amount)), 0);
    const grossProfit = net - cogs;
    const afterPrime = grossProfit - labor;
    const netProfit = afterPrime - opex + other;
    const amounts = [gross, deductions, net, cogs, grossProfit, labor, afterPrime, opex, other, netProfit];
    const fixed = entries.filter((e) => e.source === 'FIXED_COST').reduce((s, e) => s + toNumber(e.amount), 0);
    const margin = net ? grossProfit / net : 0;
    return {
      laborProvisional,
      laborLabel: laborProvisional ? 'tạm tính' : 'đã chốt',
      foodCostPct: net ? (cogs / net) * 100 : 0,
      primeCostPct: net ? ((cogs + labor) / net) * 100 : 0,
      breakEvenRevenue: margin > 0 ? (fixed + labor) / margin : 0,
      lines: amounts.map((amount, i) => ({
        line: i + 1,
        name: PNL_LABELS[i],
        amount,
        pct: net ? (amount / net) * 100 : 0,
      })),
    };
  }

  async exportFile(user: AuthUser, type: string, from: string, to: string, format: 'csv' | 'excel', branchId?: string) {
    if (branchId) assertBranchAccess(user, branchId);
    const ids = scopedBranchIds(user);
    let headers: string[] = [];
    let rows: unknown[][] = [];
    if (type === 'cashbook') {
      const entries = await this.listCashbook(user, { branchId });
      headers = ['Ngày', 'Chi nhánh', 'Khoản mục', 'Chiều', 'Số tiền', 'Trạng thái', 'Ghi chú'];
      rows = entries
        .filter((e) => e.occurredAt >= new Date(`${from}T00:00:00.000Z`) && e.occurredAt <= new Date(`${to}T23:59:59.999Z`))
        .map((e) => [e.occurredAt.toISOString(), e.branchId, e.category.name, e.direction, toNumber(e.amount), e.status, e.note ?? '']);
    } else if (type === 'pnl') {
      const pnl = branchId ? await this.branchPnl(user, branchId, from, to) : await this.chainPnl(user, from, to);
      headers = ['Dòng', 'Khoản mục', 'Số tiền', '% doanh thu thuần'];
      rows = pnl.lines.map((l) => [l.line, l.name, l.amount, l.pct]);
    } else {
      const docs = await this.prisma.stockDoc.findMany({
        where: {
          tenantId: user.tenantId,
          ...(branchId ? { branchId } : ids ? { branchId: { in: ids } } : {}),
          createdAt: { gte: new Date(`${from}T00:00:00.000Z`), lte: new Date(`${to}T23:59:59.999Z`) },
        },
        include: { lines: true },
      });
      headers = ['Phiếu', 'Loại', 'Chi nhánh', 'Ngày', 'Số dòng'];
      rows = docs.map((d) => [d.docNo, d.docType, d.branchId, d.createdAt.toISOString(), d.lines.length]);
    }
    const stamp = `${from}_${to}_${branchId ?? 'ALL'}_${new Date().toISOString()}`;
    if (format === 'csv') {
      return { body: toCsv(headers, rows), mime: 'text/csv; charset=utf-8', filename: `${type}-${stamp}.csv` };
    }
    return {
      body: toExcelXml(`Sổ thu chi ${from} ${to}`, headers, rows),
      mime: 'application/vnd.ms-excel',
      filename: `${type}-${stamp}.xls`,
    };
  }
}
