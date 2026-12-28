import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, Promotion, PromotionRule } from '@prisma/client';
import { randomBytes } from 'crypto';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import { AuthUser } from '../../../common/types';
import { assertBranchAccess } from '../../../common/branch-scope';
import { toNumber } from '../../../common/money';
import { EntitlementsService } from '../../saas/entitlements.service';
import { PricingService, QuotedLine } from '../pricing/pricing.service';
import {
  allocate,
  EngineLine,
  EnginePromotion,
  EngineResult,
  evaluatePromotions,
} from './promotion-engine';
import {
  AddComboDto,
  ComboDto,
  IssueVouchersDto,
  PromotionDto,
  PromotionRuleDto,
  UpdateComboDto,
  UpdatePromotionDto,
} from './dto';

type Tx = Prisma.TransactionClient;
const VOUCHER_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function randomCode(len: number) {
  const bytes = randomBytes(len);
  return Array.from(bytes, (b) => VOUCHER_ALPHABET[b % VOUCHER_ALPHABET.length]).join('');
}

const jsonList = <T>(v: unknown): T[] | null => (Array.isArray(v) && v.length ? (v as T[]) : null);

export function toEnginePromotion(p: Promotion & { rules: PromotionRule[] }): EnginePromotion {
  return {
    id: p.id,
    code: p.code,
    name: p.name,
    type: p.type,
    value: toNumber(p.value),
    priority: p.priority,
    exclusive: p.exclusive,
    requiresVoucher: p.requiresVoucher,
    minSubtotal: toNumber(p.minSubtotal),
    maxDiscount: p.maxDiscount === null ? null : toNumber(p.maxDiscount),
    buyQty: p.buyQty,
    getQty: p.getQty,
    branchIds: jsonList<string>(p.branchIds),
    orderTypes: jsonList<string>(p.orderTypes),
    daysOfWeek: jsonList<number>(p.daysOfWeek),
    startTime: p.startTime,
    endTime: p.endTime,
    startAt: p.startAt,
    endAt: p.endAt,
    rules: p.rules.map((r) => ({ menuItemId: r.menuItemId, variantId: r.variantId, categoryId: r.categoryId })),
  };
}

@Injectable()
export class PromotionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly entitlements: EntitlementsService,
    private readonly pricing: PricingService,
  ) {}

  // ---------- Promotions (FN-0601, FN-0602) ----------

  list(user: AuthUser, q: { active?: string }) {
    return this.prisma.promotion.findMany({
      where: { tenantId: user.tenantId, ...(q.active === '1' ? { isActive: true } : {}) },
      include: { rules: true, _count: { select: { vouchers: true } } },
      orderBy: [{ isActive: 'desc' }, { priority: 'desc' }, { createdAt: 'desc' }],
    });
  }

  async get(user: AuthUser, id: string) {
    const row = await this.prisma.promotion.findFirst({
      where: { id, tenantId: user.tenantId },
      include: { rules: true, _count: { select: { vouchers: true } } },
    });
    if (!row) throw new NotFoundException('Không tìm thấy CTKM');
    return row;
  }

  private async validate(
    user: AuthUser,
    dto: Partial<PromotionDto> & { type: Promotion['type']; value: number; startAt: string | Date; endAt: string | Date },
  ) {
    if (new Date(dto.startAt) > new Date(dto.endAt)) {
      throw new BadRequestException('Ngày bắt đầu phải trước hoặc bằng ngày kết thúc');
    }
    if (dto.type === 'PERCENT' && (dto.value <= 0 || dto.value > 100)) {
      throw new BadRequestException('Giảm % phải trong khoảng 0-100');
    }
    if (dto.type === 'AMOUNT' && dto.value <= 0) {
      throw new BadRequestException('Số tiền giảm phải lớn hơn 0');
    }
    if (dto.type === 'BUY_X_GET_Y' && (!dto.buyQty || !dto.getQty)) {
      throw new BadRequestException('Mua X tặng Y cần số lượng mua và số lượng tặng');
    }
    if ((dto.startTime && !dto.endTime) || (!dto.startTime && dto.endTime)) {
      throw new BadRequestException('Khung giờ vàng cần cả giờ bắt đầu và giờ kết thúc');
    }
    if (dto.branchIds?.length) {
      const count = await this.prisma.branch.count({ where: { tenantId: user.tenantId, id: { in: dto.branchIds } } });
      if (count !== dto.branchIds.length) throw new BadRequestException('Chi nhánh không thuộc tenant');
      for (const b of dto.branchIds) assertBranchAccess(user, b);
    }
    await this.validateRules(user.tenantId, dto.rules ?? []);
  }

  private async validateRules(tenantId: string, rules: PromotionRuleDto[]) {
    for (const r of rules) {
      if (!r.menuItemId && !r.variantId && !r.categoryId) {
        throw new BadRequestException('Điều kiện CTKM cần món, size hoặc nhóm món');
      }
      if (r.menuItemId && !(await this.prisma.menuItem.findFirst({ where: { id: r.menuItemId, tenantId } }))) {
        throw new BadRequestException('Món trong điều kiện CTKM không thuộc tenant');
      }
      if (r.variantId && !(await this.prisma.itemVariant.findFirst({ where: { id: r.variantId, tenantId } }))) {
        throw new BadRequestException('Size trong điều kiện CTKM không thuộc tenant');
      }
      if (r.categoryId && !(await this.prisma.category.findFirst({ where: { id: r.categoryId, tenantId } }))) {
        throw new BadRequestException('Nhóm món trong điều kiện CTKM không thuộc tenant');
      }
    }
  }

  async create(user: AuthUser, dto: PromotionDto) {
    await this.validate(user, dto);
    if (await this.prisma.promotion.findFirst({ where: { tenantId: user.tenantId, code: dto.code } })) {
      throw new ConflictException('Mã CTKM đã tồn tại');
    }
    const row = await this.prisma.promotion.create({
      data: {
        tenantId: user.tenantId,
        code: dto.code,
        name: dto.name,
        type: dto.type,
        value: dto.value,
        priority: dto.priority ?? 0,
        exclusive: dto.exclusive ?? false,
        requiresVoucher: dto.requiresVoucher ?? false,
        minSubtotal: dto.minSubtotal ?? 0,
        maxDiscount: dto.maxDiscount ?? null,
        buyQty: dto.buyQty ?? null,
        getQty: dto.getQty ?? null,
        branchIds: dto.branchIds?.length ? dto.branchIds : Prisma.JsonNull,
        orderTypes: dto.orderTypes?.length ? dto.orderTypes : Prisma.JsonNull,
        daysOfWeek: dto.daysOfWeek?.length ? dto.daysOfWeek : Prisma.JsonNull,
        startTime: dto.startTime ?? null,
        endTime: dto.endTime ?? null,
        startAt: new Date(dto.startAt),
        endAt: new Date(dto.endAt),
        isActive: dto.isActive ?? true,
        createdById: user.sub,
        rules: { create: (dto.rules ?? []).map((r) => ({ tenantId: user.tenantId, ...r })) },
      },
      include: { rules: true },
    });
    await this.audit.append({
      tenantId: user.tenantId,
      actorId: user.sub,
      action: 'PROMOTION_CREATE',
      entityType: 'Promotion',
      entityId: row.id,
      afterJson: { code: row.code, type: row.type, value: dto.value, exclusive: row.exclusive, priority: row.priority },
    });
    return row;
  }

  async update(user: AuthUser, id: string, dto: UpdatePromotionDto) {
    const before = await this.get(user, id);
    const merged = {
      ...dto,
      type: before.type,
      value: dto.value ?? toNumber(before.value),
      buyQty: before.buyQty,
      getQty: before.getQty,
      startAt: dto.startAt ?? before.startAt,
      endAt: dto.endAt ?? before.endAt,
      startTime: dto.startTime === undefined ? before.startTime : dto.startTime,
      endTime: dto.endTime === undefined ? before.endTime : dto.endTime,
    };
    await this.validate(user, merged as never);
    const row = await this.prisma.$transaction(async (tx) => {
      if (dto.rules) {
        await tx.promotionRule.deleteMany({ where: { promotionId: id, tenantId: user.tenantId } });
        if (dto.rules.length) {
          await tx.promotionRule.createMany({
            data: dto.rules.map((r) => ({ tenantId: user.tenantId, promotionId: id, ...r })),
          });
        }
      }
      return tx.promotion.update({
        where: { id },
        data: {
          name: dto.name,
          value: dto.value,
          priority: dto.priority,
          exclusive: dto.exclusive,
          minSubtotal: dto.minSubtotal,
          maxDiscount: dto.maxDiscount === undefined ? undefined : dto.maxDiscount,
          branchIds: dto.branchIds === undefined ? undefined : dto.branchIds?.length ? dto.branchIds : Prisma.JsonNull,
          orderTypes: dto.orderTypes === undefined ? undefined : dto.orderTypes?.length ? dto.orderTypes : Prisma.JsonNull,
          daysOfWeek: dto.daysOfWeek === undefined ? undefined : dto.daysOfWeek?.length ? dto.daysOfWeek : Prisma.JsonNull,
          startTime: dto.startTime === undefined ? undefined : dto.startTime,
          endTime: dto.endTime === undefined ? undefined : dto.endTime,
          startAt: dto.startAt ? new Date(dto.startAt) : undefined,
          endAt: dto.endAt ? new Date(dto.endAt) : undefined,
          isActive: dto.isActive,
        },
        include: { rules: true },
      });
    });
    await this.audit.append({
      tenantId: user.tenantId,
      actorId: user.sub,
      action: 'PROMOTION_UPDATE',
      entityType: 'Promotion',
      entityId: id,
      beforeJson: { value: toNumber(before.value), priority: before.priority, exclusive: before.exclusive, isActive: before.isActive },
      afterJson: { value: toNumber(row.value), priority: row.priority, exclusive: row.exclusive, isActive: row.isActive },
    });
    return row;
  }

  /** Promotions already used on bills are only deactivated so reporting keeps its history. */
  async remove(user: AuthUser, id: string) {
    const before = await this.get(user, id);
    const used = await this.prisma.orderDiscount.count({ where: { tenantId: user.tenantId, promotionId: id } });
    const usedVouchers = await this.prisma.voucher.count({
      where: { tenantId: user.tenantId, promotionId: id, usedCount: { gt: 0 } },
    });
    let result: { deleted: boolean };
    if (used || usedVouchers) {
      await this.prisma.promotion.update({ where: { id }, data: { isActive: false } });
      result = { deleted: false };
    } else {
      await this.prisma.$transaction([
        this.prisma.voucher.deleteMany({ where: { tenantId: user.tenantId, promotionId: id } }),
        this.prisma.promotion.delete({ where: { id } }),
      ]);
      result = { deleted: true };
    }
    await this.audit.append({
      tenantId: user.tenantId,
      actorId: user.sub,
      action: result.deleted ? 'PROMOTION_DELETE' : 'PROMOTION_DEACTIVATE',
      entityType: 'Promotion',
      entityId: id,
      beforeJson: { code: before.code },
    });
    return result;
  }

  // ---------- Vouchers (FN-0604) ----------

  listVouchers(user: AuthUser, promotionId?: string) {
    return this.prisma.voucher.findMany({
      where: { tenantId: user.tenantId, ...(promotionId ? { promotionId } : {}) },
      include: { promotion: { select: { code: true, name: true } } },
      orderBy: { createdAt: 'desc' },
      take: 1000,
    });
  }

  async issueVouchers(user: AuthUser, dto: IssueVouchersDto) {
    const promotion = await this.get(user, dto.promotionId);
    if (dto.code && dto.quantity !== 1) throw new BadRequestException('Mã cố định chỉ phát hành 1 voucher');
    const batchNo = `B${Date.now().toString(36).toUpperCase()}`;
    const codes = new Set<string>();
    if (dto.code) codes.add(dto.code);
    while (codes.size < dto.quantity) codes.add(`${dto.prefix ?? ''}${randomCode(8)}`);
    if (dto.code && (await this.prisma.voucher.findFirst({ where: { tenantId: user.tenantId, code: dto.code } }))) {
      throw new ConflictException('Mã voucher đã tồn tại');
    }
    const created = await this.prisma.voucher.createMany({
      data: [...codes].map((code) => ({
        tenantId: user.tenantId,
        promotionId: promotion.id,
        code,
        batchNo,
        maxUses: dto.maxUses ?? 1,
        expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null,
      })),
      skipDuplicates: true,
    });
    await this.audit.append({
      tenantId: user.tenantId,
      actorId: user.sub,
      action: 'VOUCHER_ISSUE',
      entityType: 'Promotion',
      entityId: promotion.id,
      afterJson: { batchNo, quantity: created.count, maxUses: dto.maxUses ?? 1 },
    });
    return this.prisma.voucher.findMany({ where: { tenantId: user.tenantId, batchNo }, orderBy: { code: 'asc' } });
  }

  async deactivateVoucher(user: AuthUser, id: string) {
    const v = await this.prisma.voucher.findFirst({ where: { id, tenantId: user.tenantId } });
    if (!v) throw new NotFoundException('Không tìm thấy voucher');
    const row = await this.prisma.voucher.update({ where: { id }, data: { isActive: false } });
    await this.audit.append({
      tenantId: user.tenantId,
      actorId: user.sub,
      action: 'VOUCHER_DEACTIVATE',
      entityType: 'Voucher',
      entityId: id,
    });
    return row;
  }

  /** Throws with a cashier-readable reason when the code cannot be used now. */
  async checkVoucher(tenantId: string, code: string, tx: Tx | PrismaService = this.prisma) {
    const voucher = await tx.voucher.findFirst({
      where: { tenantId, code: code.trim().toUpperCase() },
      include: { promotion: true },
    });
    if (!voucher) throw new NotFoundException('Mã voucher không tồn tại');
    this.assertVoucherUsable(voucher);
    return voucher;
  }

  assertVoucherUsable(v: {
    isActive: boolean;
    expiresAt: Date | null;
    usedCount: number;
    maxUses: number;
    promotion: { isActive: boolean; endAt: Date };
  }) {
    const now = new Date();
    if (!v.isActive || !v.promotion.isActive) throw new BadRequestException('Voucher đã bị khoá');
    if ((v.expiresAt && v.expiresAt < now) || v.promotion.endAt < now) throw new BadRequestException('Voucher đã hết hạn');
    if (v.usedCount >= v.maxUses) throw new BadRequestException('Voucher đã hết lượt sử dụng');
  }

  // ---------- Combos (FN-0204) ----------

  listCombos(user: AuthUser, q: { branchId?: string; active?: string }) {
    if (q.branchId) assertBranchAccess(user, q.branchId);
    return this.prisma.combo
      .findMany({
        where: { tenantId: user.tenantId, ...(q.active === '1' ? { isActive: true } : {}) },
        include: {
          items: {
            orderBy: { sortOrder: 'asc' },
            include: { menuItem: { select: { id: true, name: true, variants: { select: { id: true, name: true, price: true } } } } },
          },
        },
        orderBy: { createdAt: 'desc' },
      })
      .then((rows) =>
        q.branchId
          ? rows.filter((c) => {
              const ids = jsonList<string>(c.branchIds);
              return !ids || ids.includes(q.branchId!);
            })
          : rows,
      );
  }

  private async ensureCombo(tenantId: string, id: string) {
    const combo = await this.prisma.combo.findFirst({ where: { id, tenantId }, include: { items: true } });
    if (!combo) throw new NotFoundException('Không tìm thấy combo');
    return combo;
  }

  async createCombo(user: AuthUser, dto: ComboDto) {
    if (await this.prisma.combo.findFirst({ where: { tenantId: user.tenantId, code: dto.code } })) {
      throw new ConflictException('Mã combo đã tồn tại');
    }
    if (dto.startAt && dto.endAt && new Date(dto.startAt) > new Date(dto.endAt)) {
      throw new BadRequestException('Ngày bắt đầu phải trước ngày kết thúc');
    }
    for (const item of dto.items) {
      const menuItem = await this.prisma.menuItem.findFirst({
        where: { id: item.menuItemId, tenantId: user.tenantId },
        include: { variants: true },
      });
      if (!menuItem) throw new BadRequestException('Món trong combo không thuộc tenant');
      if (item.variantId && !menuItem.variants.some((v) => v.id === item.variantId)) {
        throw new BadRequestException('Size không thuộc món trong combo');
      }
    }
    if (dto.branchIds?.length) {
      const count = await this.prisma.branch.count({ where: { tenantId: user.tenantId, id: { in: dto.branchIds } } });
      if (count !== dto.branchIds.length) throw new BadRequestException('Chi nhánh không thuộc tenant');
    }
    const combo = await this.prisma.combo.create({
      data: {
        tenantId: user.tenantId,
        code: dto.code,
        name: dto.name,
        price: dto.price,
        branchIds: dto.branchIds?.length ? dto.branchIds : Prisma.JsonNull,
        startAt: dto.startAt ? new Date(dto.startAt) : null,
        endAt: dto.endAt ? new Date(dto.endAt) : null,
        isActive: dto.isActive ?? true,
        items: {
          create: dto.items.map((i, idx) => ({
            tenantId: user.tenantId,
            menuItemId: i.menuItemId,
            variantId: i.variantId ?? null,
            qty: i.qty ?? 1,
            sortOrder: idx,
          })),
        },
      },
      include: { items: true },
    });
    await this.audit.append({
      tenantId: user.tenantId,
      actorId: user.sub,
      action: 'COMBO_CREATE',
      entityType: 'Combo',
      entityId: combo.id,
      afterJson: { code: combo.code, price: combo.price, items: dto.items.length },
    });
    return combo;
  }

  async updateCombo(user: AuthUser, id: string, dto: UpdateComboDto) {
    const before = await this.ensureCombo(user.tenantId, id);
    if (dto.branchIds?.length) {
      const ids = [...new Set(dto.branchIds)];
      const count = await this.prisma.branch.count({ where: { tenantId: user.tenantId, id: { in: ids } } });
      if (count !== ids.length) throw new BadRequestException('Chi nhánh không thuộc tenant');
    }
    const combo = await this.prisma.combo.update({
      where: { id },
      data: {
        name: dto.name,
        price: dto.price,
        branchIds: dto.branchIds === undefined ? undefined : dto.branchIds?.length ? dto.branchIds : Prisma.JsonNull,
        startAt: dto.startAt === undefined ? undefined : dto.startAt ? new Date(dto.startAt) : null,
        endAt: dto.endAt === undefined ? undefined : dto.endAt ? new Date(dto.endAt) : null,
        isActive: dto.isActive,
      },
      include: { items: true },
    });
    await this.audit.append({
      tenantId: user.tenantId,
      actorId: user.sub,
      action: 'COMBO_UPDATE',
      entityType: 'Combo',
      entityId: id,
      beforeJson: { price: before.price, isActive: before.isActive },
      afterJson: { price: combo.price, isActive: combo.isActive },
    });
    return combo;
  }

  /**
   * FN-0204: one order line per combo unit; the combo price is split across units in
   * proportion to their standard price so the allocations always sum to the combo price.
   * Toppings/options picked inside a combo are charged on top.
   */
  async quoteCombo(tenantId: string, branchId: string, dto: AddComboDto) {
    const combo = await this.ensureCombo(tenantId, dto.comboId);
    const now = new Date();
    const branches = jsonList<string>(combo.branchIds);
    if (!combo.isActive || (combo.startAt && combo.startAt > now) || (combo.endAt && combo.endAt < now)) {
      throw new BadRequestException('Combo không còn hiệu lực');
    }
    if (branches && !branches.includes(branchId)) throw new BadRequestException('Combo không áp dụng cho chi nhánh này');
    const sets = dto.qty ?? 1;
    const result: { instanceId: string; lines: QuotedLine[] }[] = [];
    for (let s = 0; s < sets; s++) {
      const units: QuotedLine[] = [];
      for (const item of [...combo.items].sort((a, b) => a.sortOrder - b.sortOrder)) {
        const picked = dto.selections?.find((x) => x.comboItemId === item.id)?.optionIds;
        const optionIds = picked ?? (await this.pricing.defaultOptionIds(tenantId, item.menuItemId));
        for (let u = 0; u < item.qty; u++) {
          units.push(
            await this.pricing.quoteLine(tenantId, branchId, {
              menuItemId: item.menuItemId,
              variantId: item.variantId ?? undefined,
              optionIds,
              qty: 1,
            }),
          );
        }
      }
      const weights = Object.fromEntries(units.map((u, i) => [String(i).padStart(3, '0'), Math.max(1, u.basePrice)]));
      const split = allocate(combo.price, weights);
      const allocated = units.map((u, i) => split[String(i).padStart(3, '0')] ?? 0);
      const diff = combo.price - allocated.reduce((a, b) => a + b, 0);
      if (diff !== 0 && allocated.length) allocated[0] += diff;
      result.push({
        instanceId: randomBytes(8).toString('hex'),
        lines: units.map((u, i) => {
          const optionDelta = u.unitPrice - u.basePrice;
          const unitPrice = allocated[i] + optionDelta;
          return { ...u, unitPrice, lineTotal: unitPrice, basePrice: allocated[i], priceSource: 'COMBO' as const };
        }),
      });
    }
    return { combo, sets: result };
  }

  // ---------- Engine adapter (FN-0603, BR-03, BR-04) ----------

  async evaluateForOrder(
    tenantId: string,
    order: { branchId: string; orderType: string; voucherId: string | null },
    lines: Array<{
      id: string;
      menuItemId: string;
      variantId: string | null;
      qty: number;
      unitPrice: unknown;
      lineTotal: unknown;
      comboId: string | null;
      options: { priceDelta: unknown }[];
    }>,
    manualDiscount: number,
    tx: Tx | PrismaService = this.prisma,
  ): Promise<EngineResult> {
    const empty: EngineResult = { applied: [], lineDiscounts: {}, total: 0, skipped: [] };
    if (!lines.length) return empty;
    if (!(await this.entitlements.isEnabled(tenantId, 'PROMOTIONS'))) return empty;
    const now = new Date();
    const promotions = await tx.promotion.findMany({
      where: { tenantId, isActive: true, startAt: { lte: now }, endAt: { gte: now } },
      include: { rules: true },
    });
    if (!promotions.length) return empty;
    const branch = await tx.branch.findFirst({ where: { id: order.branchId, tenantId } });
    const items = await tx.menuItem.findMany({
      where: { tenantId, id: { in: [...new Set(lines.map((l) => l.menuItemId))] } },
      select: { id: true, categoryId: true },
    });
    const categoryOf = new Map(items.map((i) => [i.id, i.categoryId]));
    const voucher = order.voucherId
      ? await tx.voucher.findFirst({ where: { id: order.voucherId, tenantId } })
      : null;
    const engineLines: EngineLine[] = lines.map((l) => ({
      id: l.id,
      menuItemId: l.menuItemId,
      variantId: l.variantId,
      categoryId: categoryOf.get(l.menuItemId) ?? null,
      qty: l.qty,
      unitPrice: toNumber(l.unitPrice as never),
      optionDelta: l.options.reduce((s, o) => s + toNumber(o.priceDelta as never), 0),
      lineTotal: toNumber(l.lineTotal as never),
      comboId: l.comboId,
    }));
    return evaluatePromotions(engineLines, promotions.map(toEnginePromotion), {
      branchId: order.branchId,
      orderType: order.orderType,
      now,
      timeZone: branch?.timezone ?? 'Asia/Ho_Chi_Minh',
      voucher: voucher ? { id: voucher.id, promotionId: voucher.promotionId } : null,
      manualDiscount,
    });
  }
}
