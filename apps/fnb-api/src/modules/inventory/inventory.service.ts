import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, StockDocType } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../core/audit/audit.service';
import {
  AuthUser,
  COST_VIEW_ROLES,
  INVENTORY_APPROVE_ROLES,
} from '../../common/types';
import { assertBranchAccess, scopedBranchIds } from '../../common/branch-scope';
import { assertPeriodOpenForBranch } from '../../common/accounting-period';
import { toNumber } from '../../common/money';

type Tx = Prisma.TransactionClient;

@Injectable()
export class InventoryService {
  failNextDeduction = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async assertPeriodOpen(tenantId: string, date: Date, branchId?: string) {
    if (branchId) {
      await assertPeriodOpenForBranch(this.prisma, tenantId, branchId, date);
      return;
    }
    const period = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
    const locked = await this.prisma.accountingPeriod.findFirst({
      where: { tenantId, period, status: 'CLOSED' },
    });
    if (locked) throw new BadRequestException('Kỳ kế toán đã khoá, không ghi lùi ngày');
  }

  hideCost<T>(user: AuthUser, payload: T): T {
    if (COST_VIEW_ROLES.includes(user.roleCode)) return payload;
    return JSON.parse(
      JSON.stringify(payload, (key, value) =>
        ['avgCost', 'unitCost', 'costTotal', 'amount'].includes(key) ? undefined : value,
      ),
    ) as T;
  }

  async defaultWarehouse(tenantId: string, branchId: string, tx: Tx | PrismaService = this.prisma) {
    const wh = await tx.warehouse.findFirst({
      where: { tenantId, branchId, isDefault: true },
    });
    if (!wh) throw new BadRequestException('Chi nhánh chưa có kho mặc định');
    return wh;
  }

  listIngredients(tenantId: string) {
    return this.prisma.ingredient.findMany({
      where: { tenantId },
      include: { units: true },
      orderBy: { name: 'asc' },
    });
  }

  async createIngredient(
    user: AuthUser,
    dto: { sku: string; name: string; baseUnit: 'ML' | 'G' | 'PIECE'; minQty?: number; groupName?: string },
  ) {
    const row = await this.prisma.ingredient.create({
      data: {
        tenantId: user.tenantId,
        sku: dto.sku,
        name: dto.name,
        baseUnit: dto.baseUnit,
        minQty: dto.minQty ?? 0,
        groupName: dto.groupName,
      },
    });
    await this.audit.append({
      tenantId: user.tenantId,
      actorId: user.sub,
      action: 'INGREDIENT_CREATE',
      entityType: 'Ingredient',
      entityId: row.id,
    });
    return row;
  }

  async addUnit(user: AuthUser, ingredientId: string, name: string, factorToBase: number) {
    if (!(factorToBase > 0)) throw new BadRequestException('Hệ số quy đổi phải lớn hơn 0');
    const ing = await this.prisma.ingredient.findFirst({
      where: { id: ingredientId, tenantId: user.tenantId },
    });
    if (!ing) throw new NotFoundException('Không tìm thấy nguyên liệu');
    return this.prisma.ingredientUnit.create({
      data: { tenantId: user.tenantId, ingredientId, name, factorToBase },
    });
  }

  listRecipes(tenantId: string) {
    return this.prisma.recipe.findMany({
      where: { tenantId, isActive: true },
      include: { lines: { include: { ingredient: true } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  async upsertRecipe(
    user: AuthUser,
    dto: {
      menuItemId?: string;
      variantId?: string;
      optionId?: string;
      wastePct?: number;
      effectiveFrom?: string;
      lines: { ingredientId: string; qtyBase: number }[];
    },
  ) {
    if (!dto.lines?.length) throw new BadRequestException('BOM phải có nguyên liệu');
    for (const line of dto.lines) {
      if (!(line.qtyBase > 0)) throw new BadRequestException('Số lượng phải dương');
      const ing = await this.prisma.ingredient.findFirst({
        where: { id: line.ingredientId, tenantId: user.tenantId },
      });
      if (!ing) throw new BadRequestException('Nguyên liệu không thuộc tenant');
    }
    if (dto.menuItemId) {
      const item = await this.prisma.menuItem.findFirst({
        where: { id: dto.menuItemId, tenantId: user.tenantId },
      });
      if (!item) throw new BadRequestException('Món không thuộc tenant');
    }
    const last = await this.prisma.recipe.findFirst({
      where: {
        tenantId: user.tenantId,
        menuItemId: dto.menuItemId ?? null,
        variantId: dto.variantId ?? null,
        optionId: dto.optionId ?? null,
      },
      orderBy: { version: 'desc' },
    });
    const effectiveFrom = dto.effectiveFrom ? new Date(dto.effectiveFrom) : new Date();
    const future = effectiveFrom.getTime() > Date.now();
    if (last && !future) {
      await this.prisma.recipe.update({ where: { id: last.id }, data: { isActive: false } });
    }
    return this.prisma.recipe.create({
      data: {
        tenantId: user.tenantId,
        menuItemId: dto.menuItemId,
        variantId: dto.variantId,
        optionId: dto.optionId,
        version: (last?.version ?? 0) + 1,
        wastePct: dto.wastePct ?? 0,
        effectiveFrom,
        isActive: true,
        lines: {
          create: dto.lines.map((l) => ({
            tenantId: user.tenantId,
            ingredientId: l.ingredientId,
            qtyBase: l.qtyBase,
          })),
        },
      },
      include: { lines: true },
    });
  }

  async assertItemBomComplete(
    tenantId: string,
    menuItemId: string,
    tx: Tx | PrismaService = this.prisma,
  ) {
    const item = await tx.menuItem.findFirst({
      where: { id: menuItemId, tenantId },
      include: { variants: true },
    });
    if (!item?.trackStock) return;
    for (const variant of item.variants) {
      const recipe = await this.activeRecipe(tenantId, item.id, variant.id, null, tx);
      if (!recipe) {
        throw new BadRequestException(`Món ${item.name} size ${variant.name} chưa có BOM`);
      }
    }
  }

  async activeRecipe(
    tenantId: string,
    menuItemId: string | null,
    variantId: string | null,
    optionId: string | null,
    tx: Tx | PrismaService = this.prisma,
  ) {
    return tx.recipe.findFirst({
      where: {
        tenantId,
        isActive: true,
        effectiveFrom: { lte: new Date() },
        menuItemId,
        variantId,
        optionId,
      },
      include: { lines: true },
      orderBy: { version: 'desc' },
    });
  }

  async listWarehouses(user: AuthUser, branchId?: string) {
    if (branchId) assertBranchAccess(user, branchId);
    const ids = scopedBranchIds(user);
    return this.prisma.warehouse.findMany({
      where: {
        tenantId: user.tenantId,
        ...(branchId ? { branchId } : {}),
        ...(ids ? { branchId: { in: ids } } : {}),
      },
      orderBy: { name: 'asc' },
    });
  }

  async listBalances(user: AuthUser, branchId?: string) {
    if (branchId) assertBranchAccess(user, branchId);
    const ids = scopedBranchIds(user);
    const warehouses = await this.prisma.warehouse.findMany({
      where: {
        tenantId: user.tenantId,
        ...(branchId ? { branchId } : {}),
        ...(ids ? { branchId: { in: ids } } : {}),
      },
    });
    const rows = await this.prisma.stockBalance.findMany({
      where: { tenantId: user.tenantId, warehouseId: { in: warehouses.map((w) => w.id) } },
      include: { ingredient: true, warehouse: true },
    });
    return this.hideCost(user, rows);
  }

  async lowStock(user: AuthUser, branchId?: string) {
    const balances = (await this.listBalances(user, branchId)) as Array<{
      qtyBase: unknown;
      ingredient: { minQty: unknown; name: string };
      warehouse: { name: string };
      ingredientId: string;
      warehouseId: string;
    }>;
    const thresholds = await this.prisma.stockThreshold.findMany({
      where: { tenantId: user.tenantId },
    });
    return balances.filter((b) => {
      const th = thresholds.find(
        (t) => t.warehouseId === b.warehouseId && t.ingredientId === b.ingredientId,
      );
      const min = th ? toNumber(th.minQty) : Number(b.ingredient.minQty);
      return Number(b.qtyBase) < min;
    });
  }

  async ledger(user: AuthUser, warehouseId: string, ingredientId?: string) {
    const wh = await this.prisma.warehouse.findFirst({
      where: { id: warehouseId, tenantId: user.tenantId },
    });
    if (!wh) throw new NotFoundException('Không tìm thấy kho');
    assertBranchAccess(user, wh.branchId);
    const rows = await this.prisma.stockLedger.findMany({
      where: {
        tenantId: user.tenantId,
        warehouseId,
        ...(ingredientId ? { ingredientId } : {}),
      },
      include: { ingredient: true },
      orderBy: { createdAt: 'asc' },
    });
    return this.hideCost(user, rows);
  }

  async receive(
    user: AuthUser,
    dto: {
      branchId: string;
      supplierName: string;
      docNo?: string;
      idempotencyKey?: string;
      supplierId?: string;
      unpaid?: boolean;
      lines: {
        ingredientId: string;
        qty: number;
        unitName: string;
        unitCost: number;
        lotNo?: string;
        expiryDate?: string;
      }[];
    },
  ) {
    assertBranchAccess(user, dto.branchId);
    await this.assertPeriodOpen(user.tenantId, new Date(), dto.branchId);
    if (dto.idempotencyKey) {
      const cached = await this.prisma.idempotencyKey.findFirst({
        where: { tenantId: user.tenantId, key: dto.idempotencyKey },
      });
      if (cached) return cached.responseJson;
    }
    if (dto.docNo) {
      const existing = await this.prisma.stockDoc.findFirst({
        where: { tenantId: user.tenantId, docNo: dto.docNo },
        include: { lines: true },
      });
      if (existing) return existing;
    }
    const posted = await this.prisma.$transaction(async (tx) => {
      const wh = await this.defaultWarehouse(user.tenantId, dto.branchId, tx);
      const lines = [];
      for (const line of dto.lines) {
        const ing = await tx.ingredient.findFirst({
          where: { id: line.ingredientId, tenantId: user.tenantId },
          include: { units: true },
        });
        if (!ing) throw new BadRequestException('Nguyên liệu không thuộc tenant');
        if (!(line.qty > 0)) throw new BadRequestException('Số lượng phải dương');
        let factor = 1;
        if (line.unitName && line.unitName !== ing.baseUnit) {
          const unit = ing.units.find((u) => u.name === line.unitName);
          if (!unit) throw new BadRequestException(`Chưa khai báo đơn vị ${line.unitName}`);
          factor = toNumber(unit.factorToBase);
        }
        const qtyBase = line.qty * factor;
        const unitCostBase = factor ? line.unitCost / factor : line.unitCost;
        lines.push({
          ingredientId: ing.id,
          qtyBase,
          unitCost: unitCostBase,
          amount: qtyBase * unitCostBase,
          lotNo: line.lotNo,
          expiryDate: line.expiryDate ? new Date(line.expiryDate) : null,
          inputQty: line.qty,
          inputUnit: line.unitName,
        });
      }
      const doc = await this.postDoc(tx, {
        tenantId: user.tenantId,
        branchId: dto.branchId,
        warehouseId: wh.id,
        docType: 'RECEIPT',
        postedBy: user.sub,
        supplierName: dto.supplierName,
        docNo: dto.docNo,
        lines,
        inbound: true,
      });
      if (dto.unpaid && dto.supplierId) {
        const supplier = await tx.supplier.findFirst({
          where: { id: dto.supplierId, tenantId: user.tenantId },
        });
        if (!supplier) throw new BadRequestException('Nhà cung cấp không hợp lệ');
        const amount = doc.lines.reduce((s, l) => s + toNumber(l.amount), 0);
        await tx.supplierPayable.create({
          data: {
            tenantId: user.tenantId,
            supplierId: dto.supplierId,
            stockDocId: doc.id,
            amount,
          },
        });
      }
      return doc;
    });
    await this.audit.append({
      tenantId: user.tenantId,
      branchId: dto.branchId,
      actorId: user.sub,
      action: 'STOCK_RECEIPT',
      entityType: 'StockDoc',
      entityId: posted.id,
    });
    if (dto.idempotencyKey) {
      await this.prisma.idempotencyKey.create({
        data: {
          tenantId: user.tenantId,
          key: dto.idempotencyKey,
          requestHash: dto.idempotencyKey,
          responseJson: posted as unknown as Prisma.InputJsonValue,
          expiresAt: new Date(Date.now() + 7 * 24 * 3600 * 1000),
        },
      });
    }
    return posted;
  }

  /** Kitchen void/remake waste as a fraction of one order line BOM (0–1). */
  async kitchenWasteForOrderLine(
    user: AuthUser,
    branchId: string,
    line: {
      menuItemId: string;
      variantId: string | null;
      qty: number;
      itemName: string;
      options: { optionId: string; nameSnapshot: string }[];
    },
    wasteRatio: number,
    reason: string,
  ) {
    if (!(wasteRatio > 0)) return null;
    const usage = new Map<string, number>();
    const recipe = await this.activeRecipe(user.tenantId, line.menuItemId, line.variantId, null);
    if (!recipe) return null;
    const mult = (1 + toNumber(recipe.wastePct) / 100) * wasteRatio * line.qty;
    const add = (ingredientId: string, qtyBase: number) => {
      usage.set(ingredientId, (usage.get(ingredientId) ?? 0) + qtyBase);
    };
    for (const rl of recipe.lines) add(rl.ingredientId, toNumber(rl.qtyBase) * mult);
    for (const opt of line.options) {
      const option = await this.prisma.option.findFirst({
        where: { id: opt.optionId, tenantId: user.tenantId },
        include: { optionGroup: true },
      });
      if (option?.optionGroup.kind !== 'TOPPING') continue;
      const topping = await this.activeRecipe(user.tenantId, null, null, opt.optionId);
      if (topping) {
        const topMult = (1 + toNumber(topping.wastePct) / 100) * wasteRatio * line.qty;
        for (const rl of topping.lines) add(rl.ingredientId, toNumber(rl.qtyBase) * topMult);
      }
    }
    const lines = [...usage.entries()].map(([ingredientId, qtyBase]) => ({ ingredientId, qtyBase }));
    if (!lines.length) return null;
    return this.waste(user, { branchId, reason, lines });
  }

  async waste(
    user: AuthUser,
    dto: { branchId: string; reason: string; occurredAt?: string; lines: { ingredientId: string; qtyBase: number }[] },
  ) {
    if (!dto.reason?.trim()) throw new BadRequestException('Hao hụt bắt buộc có lý do');
    assertBranchAccess(user, dto.branchId);
    await this.assertPeriodOpen(user.tenantId, dto.occurredAt ? new Date(dto.occurredAt) : new Date(), dto.branchId);
    for (const line of dto.lines) {
      if (!(line.qtyBase > 0)) throw new BadRequestException('Số lượng phải dương');
      const ing = await this.prisma.ingredient.findFirst({
        where: { id: line.ingredientId, tenantId: user.tenantId },
      });
      if (!ing) throw new BadRequestException('Nguyên liệu không thuộc tenant');
    }
    return this.prisma.$transaction(async (tx) => {
      const wh = await this.defaultWarehouse(user.tenantId, dto.branchId, tx);
      return this.postDoc(tx, {
        tenantId: user.tenantId,
        branchId: dto.branchId,
        warehouseId: wh.id,
        docType: 'WASTE',
        postedBy: user.sub,
        note: dto.reason,
        inbound: false,
        lines: dto.lines.map((l) => ({
          ingredientId: l.ingredientId,
          qtyBase: l.qtyBase,
          unitCost: 0,
          amount: 0,
        })),
      });
    });
  }

  async createCount(
    user: AuthUser,
    dto: { branchId: string; occurredAt?: string; lines: { ingredientId: string; countedQty: number }[] },
  ) {
    assertBranchAccess(user, dto.branchId);
    const occurredAt = dto.occurredAt ? new Date(dto.occurredAt) : new Date();
    await this.assertPeriodOpen(user.tenantId, occurredAt, dto.branchId);
    const wh = await this.defaultWarehouse(user.tenantId, dto.branchId);
    const lines = [];
    for (const line of dto.lines) {
      if (!(line.countedQty >= 0)) throw new BadRequestException('Số lượng kiểm kê không hợp lệ');
      const ing = await this.prisma.ingredient.findFirst({
        where: { id: line.ingredientId, tenantId: user.tenantId },
      });
      if (!ing) throw new BadRequestException('Nguyên liệu không thuộc tenant');
      const bal = await this.prisma.stockBalance.findFirst({
        where: { tenantId: user.tenantId, warehouseId: wh.id, ingredientId: line.ingredientId },
      });
      lines.push({
        tenantId: user.tenantId,
        ingredientId: line.ingredientId,
        bookQty: bal?.qtyBase ?? 0,
        countedQty: line.countedQty,
      });
    }
    return this.prisma.stockCount.create({
      data: {
        tenantId: user.tenantId,
        warehouseId: wh.id,
        status: 'PENDING',
        createdBy: user.sub,
        occurredAt,
        lines: { create: lines },
      },
      include: { lines: true },
    });
  }

  async approveCount(user: AuthUser, countId: string) {
    if (!INVENTORY_APPROVE_ROLES.includes(user.roleCode)) {
      throw new ForbiddenException('Chỉ quản lý được duyệt kiểm kê');
    }
    const count = await this.prisma.stockCount.findFirst({
      where: { id: countId, tenantId: user.tenantId },
      include: { lines: true, warehouse: true },
    });
    if (!count) throw new NotFoundException('Không tìm thấy phiếu kiểm kê');
    assertBranchAccess(user, count.warehouse.branchId);
    await this.assertPeriodOpen(user.tenantId, count.occurredAt, count.warehouse.branchId);
    if (count.status === 'APPROVED') {
      return { countId: count.id, doc: null, replayed: true };
    }
    const claimed = await this.prisma.stockCount.updateMany({
      where: { id: count.id, tenantId: user.tenantId, status: 'PENDING' },
      data: { status: 'APPROVED', approvedBy: user.sub },
    });
    if (claimed.count === 0) {
      return { countId: count.id, doc: null, replayed: true };
    }
    const diffs = count.lines
      .map((l) => ({
        ingredientId: l.ingredientId,
        qtyBase: toNumber(l.countedQty) - toNumber(l.bookQty),
      }))
      .filter((l) => l.qtyBase !== 0);
    const doc = await this.prisma.$transaction(async (tx) => {
      const posted =
        diffs.length === 0
          ? null
          : await this.postDoc(tx, {
              tenantId: user.tenantId,
              branchId: count.warehouse.branchId,
              warehouseId: count.warehouseId,
              docType: 'STOCKTAKE',
              postedBy: user.sub,
              note: `Kiểm kê ${count.id}`,
              inbound: true,
              signed: true,
              lines: diffs.map((d) => ({
                ingredientId: d.ingredientId,
                qtyBase: d.qtyBase,
                unitCost: 0,
                amount: 0,
              })),
            });
      return posted;
    });
    await this.audit.append({
      tenantId: user.tenantId,
      branchId: count.warehouse.branchId,
      actorId: user.sub,
      action: 'STOCK_COUNT_APPROVE',
      entityType: 'StockCount',
      entityId: count.id,
    });
    return { countId: count.id, doc };
  }

  async updatePostedDoc() {
    throw new BadRequestException('Phiếu kho đã ghi sổ không được sửa hoặc xoá');
  }

  async deductForPaidOrder(
    tx: Tx,
    ctx: { tenantId: string; branchId: string; orderId: string; offline?: boolean },
  ) {
    if (this.failNextDeduction) {
      this.failNextDeduction = false;
      throw new BadRequestException('Giả lập lỗi ghi phiếu kho');
    }
    const existing = await tx.stockDoc.findFirst({
      where: { tenantId: ctx.tenantId, refOrderId: ctx.orderId, docType: 'SALE_BOM' },
    });
    if (existing) return existing;

    const order = await tx.order.findFirst({
      where: { id: ctx.orderId, tenantId: ctx.tenantId },
      include: { lines: { include: { options: true } } },
    });
    if (!order) throw new NotFoundException('Không tìm thấy đơn');
    const tenant = await tx.tenant.findFirstOrThrow({ where: { id: ctx.tenantId } });
    const wh = await this.defaultWarehouse(ctx.tenantId, ctx.branchId, tx);

    const usage = new Map<string, { qty: number; costHint: number }>();
    for (const line of order.lines) {
      if (line.kitchenLineStatus === 'VOIDED') continue;
      if (line.isComplimentary && line.remakeOfLineId) continue;
      const item = await tx.menuItem.findFirst({
        where: { id: line.menuItemId, tenantId: ctx.tenantId },
      });
      if (!item?.trackStock) continue;
      await this.assertItemBomComplete(ctx.tenantId, line.menuItemId, tx);
      const recipe = await this.activeRecipe(ctx.tenantId, line.menuItemId, line.variantId, null, tx);
      if (!recipe) {
        throw new BadRequestException(`Thiếu BOM cho món ${line.itemName} size ${line.variantName ?? ''}`);
      }
      const snapshot: unknown[] = [{ recipeId: recipe.id, version: recipe.version, kind: 'ITEM' }];
      const wasteFactor = 1 + toNumber(recipe.wastePct) / 100;
      let lineCost = 0;
      const applyLines = async (lines: { ingredientId: string; qtyBase: Prisma.Decimal }[], mult: number) => {
        for (const rl of lines) {
          const qty = toNumber(rl.qtyBase) * wasteFactor * mult;
          const prev = usage.get(rl.ingredientId) ?? { qty: 0, costHint: 0 };
          usage.set(rl.ingredientId, { qty: prev.qty + qty, costHint: 0 });
        }
      };
      await applyLines(recipe.lines, line.qty);
      for (const opt of line.options) {
        const option = await tx.option.findFirst({
          where: { id: opt.optionId, tenantId: ctx.tenantId },
          include: { optionGroup: true },
        });
        if (option?.optionGroup.kind !== 'TOPPING') continue;
        const topping = await this.activeRecipe(ctx.tenantId, null, null, opt.optionId, tx);
        if (!topping) {
          throw new BadRequestException(`Thiếu BOM topping ${opt.nameSnapshot}`);
        }
        snapshot.push({ recipeId: topping.id, version: topping.version, kind: 'TOPPING', optionId: opt.optionId });
        await applyLines(topping.lines, line.qty);
      }
      await tx.orderLine.update({
        where: { id: line.id },
        data: { bomSnapshot: snapshot as Prisma.InputJsonValue },
      });
      void lineCost;
    }

    const ingredientIds = [...usage.keys()].sort();
    for (const ingredientId of ingredientIds) {
      const exists = await tx.stockBalance.findFirst({
        where: { tenantId: ctx.tenantId, warehouseId: wh.id, ingredientId },
      });
      if (!exists) {
        await tx.stockBalance.create({
          data: {
            tenantId: ctx.tenantId,
            warehouseId: wh.id,
            ingredientId,
            qtyBase: 0,
            avgCost: 0,
          },
        });
      }
    }
    if (ingredientIds.length) {
      await tx.$queryRaw`
        SELECT id FROM stock_balances
        WHERE tenant_id = ${ctx.tenantId} AND warehouse_id = ${wh.id}
          AND ingredient_id IN (${Prisma.join(ingredientIds)})
        ORDER BY ingredient_id
        FOR UPDATE
      `;
    }

    let needsReview = false;
    const docLines = [];
    for (const ingredientId of ingredientIds) {
      const qty = usage.get(ingredientId)!.qty;
      let bal = await tx.stockBalance.findFirst({
        where: { tenantId: ctx.tenantId, warehouseId: wh.id, ingredientId },
      });
      if (!bal) {
        bal = await tx.stockBalance.create({
          data: {
            tenantId: ctx.tenantId,
            warehouseId: wh.id,
            ingredientId,
            qtyBase: 0,
            avgCost: 0,
          },
        });
      }
      const nextQty = toNumber(bal.qtyBase) - qty;
      if (nextQty < 0) {
        if (!tenant.allowNegativeStock && !ctx.offline) {
          throw new BadRequestException('Không đủ tồn kho để thanh toán');
        }
        needsReview = true;
      }
      const unitCost =
        tenant.costingMethod === 'FIFO'
          ? await this.peekLotCost(tx, ctx.tenantId, wh.id, ingredientId, qty, toNumber(bal.avgCost))
          : toNumber(bal.avgCost);
      docLines.push({
        ingredientId,
        qtyBase: qty,
        unitCost,
        amount: qty * unitCost,
      });
    }

    const doc = await this.postDoc(tx, {
      tenantId: ctx.tenantId,
      branchId: ctx.branchId,
      warehouseId: wh.id,
      docType: 'SALE_BOM',
      postedBy: null,
      refOrderId: ctx.orderId,
      inbound: false,
      lines: docLines,
    });

    const fifoUnit = new Map(doc.lines.map((l) => [l.ingredientId, toNumber(l.unitCost)]));
    for (const line of order.lines) {
      const snap = (await tx.orderLine.findFirst({ where: { id: line.id } }))?.bomSnapshot as
        | { recipeId: string }[]
        | null;
      let cost = 0;
      if (snap) {
        for (const s of snap) {
          const recipe = await tx.recipe.findFirst({
            where: { id: s.recipeId, tenantId: ctx.tenantId },
            include: { lines: true },
          });
          if (!recipe) continue;
          const wasteFactor = 1 + toNumber(recipe.wastePct) / 100;
          for (const rl of recipe.lines) {
            const bal = await tx.stockBalance.findFirst({
              where: { tenantId: ctx.tenantId, warehouseId: wh.id, ingredientId: rl.ingredientId },
            });
            const unit =
              tenant.costingMethod === 'FIFO'
                ? (fifoUnit.get(rl.ingredientId) ?? toNumber(bal?.avgCost ?? 0))
                : toNumber(bal?.avgCost ?? 0);
            cost += toNumber(rl.qtyBase) * wasteFactor * line.qty * unit;
          }
        }
      }
      await tx.orderLine.update({
        where: { id: line.id },
        data: { costTotal: cost },
      });
    }

    await tx.order.update({
      where: { id: ctx.orderId },
      data: { stockPosted: true, stockNeedsReview: needsReview },
    });
    const pendingOutbox = await tx.outboxEvent.findMany({
      where: { tenantId: ctx.tenantId, eventType: 'OrderPaid' },
    });
    const hasOutbox = pendingOutbox.some(
      (e) => (e.payloadJson as { orderId?: string } | null)?.orderId === ctx.orderId,
    );
    if (!hasOutbox) {
      await tx.outboxEvent.create({
        data: {
          tenantId: ctx.tenantId,
          eventType: 'OrderPaid',
          payloadJson: { orderId: ctx.orderId, print: true },
        },
      });
    }
    return doc;
  }

  async reverseForVoid(
    tx: Tx,
    ctx: { tenantId: string; branchId: string; orderId: string; actorId: string; ratio?: number },
  ) {
    const sale = await tx.stockDoc.findFirst({
      where: { tenantId: ctx.tenantId, refOrderId: ctx.orderId, docType: 'SALE_BOM' },
      include: { lines: true },
    });
    if (!sale) return null;
    const ratio = Math.min(1, Math.max(0, ctx.ratio ?? 1));
    if (ratio <= 0) return null;

    const order = await tx.order.findFirst({
      where: { id: ctx.orderId, tenantId: ctx.tenantId },
      include: { lines: true },
    });
    if (!order) return null;

    const returnLines: { ingredientId: string; qtyBase: number; unitCost: number; amount: number }[] = [];
    const wasteLines: { ingredientId: string; qtyBase: number; unitCost: number; amount: number }[] = [];

    // Rebuild usage per line from snapshot to split return vs waste by prep status.
    const saleByIng = new Map(sale.lines.map((l) => [l.ingredientId, l]));
    const usageReturn = new Map<string, number>();
    const usageWaste = new Map<string, number>();

    for (const line of order.lines) {
      const snap = (line.bomSnapshot as { recipeId: string }[] | null) ?? [];
      const prepRatio = line.prepStatus === 'QUEUED' ? 1 : line.prepStatus === 'IN_PROGRESS' ? 0.5 : 0;
      for (const s of snap) {
        const recipe = await tx.recipe.findFirst({
          where: { id: s.recipeId },
          include: { lines: true },
        });
        if (!recipe) continue;
        const wasteFactor = 1 + toNumber(recipe.wastePct) / 100;
        for (const rl of recipe.lines) {
          const qty = toNumber(rl.qtyBase) * wasteFactor * line.qty * ratio;
          usageReturn.set(rl.ingredientId, (usageReturn.get(rl.ingredientId) ?? 0) + qty * prepRatio);
          usageWaste.set(rl.ingredientId, (usageWaste.get(rl.ingredientId) ?? 0) + qty * (1 - prepRatio));
        }
      }
    }

    for (const [ingredientId, qty] of usageReturn) {
      if (qty <= 0) continue;
      const src = saleByIng.get(ingredientId);
      returnLines.push({
        ingredientId,
        qtyBase: qty,
        unitCost: toNumber(src?.unitCost ?? 0),
        amount: qty * toNumber(src?.unitCost ?? 0),
      });
    }
    for (const [ingredientId, qty] of usageWaste) {
      if (qty <= 0) continue;
      const src = saleByIng.get(ingredientId);
      wasteLines.push({
        ingredientId,
        qtyBase: qty,
        unitCost: toNumber(src?.unitCost ?? 0),
        amount: qty * toNumber(src?.unitCost ?? 0),
      });
    }

    let last = null;
    if (returnLines.length) {
      last = await this.postDoc(tx, {
        tenantId: ctx.tenantId,
        branchId: ctx.branchId,
        warehouseId: sale.warehouseId,
        docType: 'RETURN',
        postedBy: ctx.actorId,
        refOrderId: ctx.orderId,
        refDocId: sale.id,
        inbound: true,
        lines: returnLines,
      });
    }
    if (wasteLines.length) {
      last = await this.postDoc(tx, {
        tenantId: ctx.tenantId,
        branchId: ctx.branchId,
        warehouseId: sale.warehouseId,
        docType: 'WASTE',
        postedBy: ctx.actorId,
        refOrderId: ctx.orderId,
        refDocId: sale.id,
        note: 'Phân loại hao hụt sau huỷ/hoàn, không trừ kho lần hai',
        inbound: false,
        applyQty: false,
        lines: wasteLines,
      });
    }
    return last;
  }

  async warningsForPos(user: AuthUser, branchId: string) {
    assertBranchAccess(user, branchId);
    const tenantId = user.tenantId;
    const wh = await this.prisma.warehouse.findFirst({
      where: { tenantId, branchId, isDefault: true },
    });
    if (!wh) return [];
    const bals = await this.prisma.stockBalance.findMany({
      where: { tenantId, warehouseId: wh.id },
      include: { ingredient: true },
    });
    return bals
      .filter((b) => toNumber(b.qtyBase) < toNumber(b.ingredient.minQty) || toNumber(b.qtyBase) < 0)
      .map((b) => ({
        ingredientId: b.ingredientId,
        name: b.ingredient.name,
        qtyBase: toNumber(b.qtyBase),
        minQty: toNumber(b.ingredient.minQty),
      }));
  }

  private async postDoc(
    tx: Tx,
    input: {
      tenantId: string;
      branchId: string;
      warehouseId: string;
      docType: StockDocType;
      postedBy: string | null;
      supplierName?: string;
      docNo?: string;
      note?: string;
      refOrderId?: string;
      refDocId?: string;
      inbound: boolean;
      signed?: boolean;
      applyQty?: boolean;
      lines: {
        ingredientId: string;
        qtyBase: number;
        unitCost: number;
        amount: number;
        lotNo?: string | null;
        expiryDate?: Date | null;
        inputQty?: number;
        inputUnit?: string;
      }[];
    },
  ) {
    const doc = await tx.stockDoc.create({
      data: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        warehouseId: input.warehouseId,
        docNo: input.docNo || `${input.docType}-${randomUUID().slice(0, 8)}`,
        docType: input.docType,
        status: 'POSTED',
        supplierName: input.supplierName,
        note: input.note,
        refOrderId: input.refOrderId,
        refDocId: input.refDocId,
        postedAt: new Date(),
        postedBy: input.postedBy,
        lines: {
          create: input.lines.map((l) => ({
            tenantId: input.tenantId,
            ingredientId: l.ingredientId,
            qtyBase: l.qtyBase,
            unitCost: l.unitCost,
            amount: l.amount,
            lotNo: l.lotNo,
            expiryDate: l.expiryDate ?? undefined,
            inputQty: l.inputQty,
            inputUnit: l.inputUnit,
          })),
        },
      },
      include: { lines: true },
    });

    const applyQty = input.applyQty !== false;
    const ids = [...new Set(input.lines.map((l) => l.ingredientId))].sort();
    for (const ingredientId of ids) {
      const exists = await tx.stockBalance.findFirst({
        where: { tenantId: input.tenantId, warehouseId: input.warehouseId, ingredientId },
      });
      if (!exists) {
        await tx.stockBalance.create({
          data: {
            tenantId: input.tenantId,
            warehouseId: input.warehouseId,
            ingredientId,
            qtyBase: 0,
            avgCost: 0,
          },
        });
      }
    }
    if (ids.length) {
      await tx.$queryRaw`
        SELECT id FROM stock_balances
        WHERE tenant_id = ${input.tenantId} AND warehouse_id = ${input.warehouseId}
          AND ingredient_id IN (${Prisma.join(ids)})
        ORDER BY ingredient_id
        FOR UPDATE
      `;
    }
    for (const ingredientId of ids) {
      const same = input.lines.filter((l) => l.ingredientId === ingredientId);
      const qtySum = same.reduce((s, l) => s + l.qtyBase, 0);
      const costSum = same.reduce((s, l) => s + l.qtyBase * l.unitCost, 0);
      const unitCost = qtySum ? costSum / qtySum : same[0].unitCost;
      let bal = await tx.stockBalance.findFirst({
        where: { tenantId: input.tenantId, warehouseId: input.warehouseId, ingredientId },
      });
      if (!bal) {
        throw new BadRequestException('Không khoá được tồn kho');
      }
      const change = !applyQty
        ? 0
        : input.signed
          ? qtySum
          : input.inbound
            ? Math.abs(qtySum)
            : -Math.abs(qtySum);
      const prevQty = toNumber(bal.qtyBase);
      const nextQty = prevQty + change;
      let avg = toNumber(bal.avgCost);
      if (input.inbound && change > 0 && input.docType === 'RECEIPT') {
        if (prevQty <= 0) avg = unitCost;
        else avg = (prevQty * avg + change * unitCost) / nextQty;
      }
      await tx.stockBalance.update({
        where: { id: bal.id },
        data: { qtyBase: nextQty, avgCost: avg },
      });
      await tx.stockLedger.create({
        data: {
          tenantId: input.tenantId,
          warehouseId: input.warehouseId,
          ingredientId,
          stockDocId: doc.id,
          qtyChange: change,
          qtyAfter: nextQty,
          unitCost: input.docType === 'RECEIPT' ? unitCost : avg,
        },
      });
      if (applyQty && change > 0) {
        for (const line of same) {
          await tx.stockLot.create({
            data: {
              tenantId: input.tenantId,
              warehouseId: input.warehouseId,
              ingredientId,
              lotNo: line.lotNo,
              expiryDate: line.expiryDate ?? undefined,
              qtyRemaining: Math.abs(line.qtyBase),
              unitCost: line.unitCost,
              sourceDocId: doc.id,
            },
          });
        }
      } else if (applyQty && change < 0) {
        await this.consumeLots(tx, input.tenantId, input.warehouseId, ingredientId, Math.abs(change));
      }
    }
    return doc;
  }

  private async consumeLots(
    tx: Tx,
    tenantId: string,
    warehouseId: string,
    ingredientId: string,
    qty: number,
  ) {
    let lots = await tx.stockLot.findMany({
      where: { tenantId, warehouseId, ingredientId, qtyRemaining: { gt: 0 } },
      orderBy: [{ expiryDate: 'asc' }, { receivedAt: 'asc' }],
    });
    if (!lots.length) {
      const bal = await tx.stockBalance.findFirst({ where: { tenantId, warehouseId, ingredientId } });
      if (bal && toNumber(bal.qtyBase) + qty > 0) {
        await tx.stockLot.create({
          data: {
            tenantId,
            warehouseId,
            ingredientId,
            qtyRemaining: toNumber(bal.qtyBase) + qty,
            unitCost: toNumber(bal.avgCost),
          },
        });
        lots = await tx.stockLot.findMany({
          where: { tenantId, warehouseId, ingredientId, qtyRemaining: { gt: 0 } },
          orderBy: [{ expiryDate: 'asc' }, { receivedAt: 'asc' }],
        });
      }
    }
    let left = qty;
    let cost = 0;
    for (const lot of lots) {
      if (left <= 0) break;
      const take = Math.min(left, toNumber(lot.qtyRemaining));
      cost += take * toNumber(lot.unitCost);
      await tx.stockLot.update({
        where: { id: lot.id },
        data: { qtyRemaining: toNumber(lot.qtyRemaining) - take },
      });
      left -= take;
    }
    return qty ? cost / qty : 0;
  }

  private async peekLotCost(
    tx: Tx,
    tenantId: string,
    warehouseId: string,
    ingredientId: string,
    qty: number,
    fallback: number,
  ) {
    const lots = await tx.stockLot.findMany({
      where: { tenantId, warehouseId, ingredientId, qtyRemaining: { gt: 0 } },
      orderBy: [{ expiryDate: 'asc' }, { receivedAt: 'asc' }],
    });
    if (!lots.length) return fallback;
    let left = qty;
    let cost = 0;
    for (const lot of lots) {
      if (left <= 0) break;
      const take = Math.min(left, toNumber(lot.qtyRemaining));
      cost += take * toNumber(lot.unitCost);
      left -= take;
    }
    if (left > 0) cost += left * fallback;
    return qty ? cost / qty : fallback;
  }

  async setCostingMethod(user: AuthUser, method: 'WEIGHTED_AVG' | 'FIFO') {
    return this.prisma.tenant.update({
      where: { id: user.tenantId },
      data: { costingMethod: method },
    });
  }

  async expiring(user: AuthUser, days = 14, branchId?: string) {
    if (branchId) assertBranchAccess(user, branchId);
    const ids = scopedBranchIds(user);
    const warehouses = await this.prisma.warehouse.findMany({
      where: {
        tenantId: user.tenantId,
        ...(branchId ? { branchId } : ids ? { branchId: { in: ids } } : {}),
      },
    });
    const until = new Date(Date.now() + days * 86400000);
    return this.prisma.stockLot.findMany({
      where: {
        tenantId: user.tenantId,
        warehouseId: { in: warehouses.map((w) => w.id) },
        qtyRemaining: { gt: 0 },
        expiryDate: { lte: until },
      },
      include: { ingredient: true, warehouse: true },
      orderBy: { expiryDate: 'asc' },
    });
  }

  async createTransfer(
    user: AuthUser,
    dto: { fromBranchId: string; toBranchId: string; lines: Array<{ ingredientId: string; qtyBase: number }> },
  ) {
    assertBranchAccess(user, dto.fromBranchId);
    await this.assertPeriodOpen(user.tenantId, new Date(), dto.fromBranchId);
    for (const line of dto.lines) {
      if (!(line.qtyBase > 0)) throw new BadRequestException('Số lượng chuyển phải dương');
    }
    return this.prisma.$transaction(async (tx) => {
      const fromWh = await this.defaultWarehouse(user.tenantId, dto.fromBranchId, tx);
      const toWh = await this.defaultWarehouse(user.tenantId, dto.toBranchId, tx);
      const lines: Array<{ ingredientId: string; qtyBase: number; unitCost: number; amount: number }> = [];
      for (const line of dto.lines) {
        const bal = await tx.stockBalance.findFirst({
          where: { tenantId: user.tenantId, warehouseId: fromWh.id, ingredientId: line.ingredientId },
        });
        lines.push({
          ingredientId: line.ingredientId,
          qtyBase: line.qtyBase,
          unitCost: toNumber(bal?.avgCost ?? 0),
          amount: line.qtyBase * toNumber(bal?.avgCost ?? 0),
        });
      }
      const outDoc = await this.postDoc(tx, {
        tenantId: user.tenantId,
        branchId: dto.fromBranchId,
        warehouseId: fromWh.id,
        docType: 'TRANSFER_OUT',
        postedBy: user.sub,
        inbound: false,
        lines,
      });
      return tx.stockTransfer.create({
        data: {
          tenantId: user.tenantId,
          fromBranchId: dto.fromBranchId,
          toBranchId: dto.toBranchId,
          fromWarehouseId: fromWh.id,
          toWarehouseId: toWh.id,
          outDocId: outDoc.id,
          createdById: user.sub,
          lines: {
            create: dto.lines.map((l, i) => ({
              tenantId: user.tenantId,
              ingredientId: l.ingredientId,
              qtyBase: l.qtyBase,
              unitCost: lines[i].unitCost,
            })),
          },
        },
        include: { lines: true },
      });
    });
  }

  async receiveTransfer(
    user: AuthUser,
    id: string,
    dto: { lines: Array<{ ingredientId: string; qtyBase: number }> },
  ) {
    const transfer = await this.prisma.stockTransfer.findFirst({
      where: { id, tenantId: user.tenantId },
      include: { lines: true },
    });
    if (!transfer) throw new NotFoundException('Không tìm thấy phiếu chuyển kho');
    assertBranchAccess(user, transfer.toBranchId);
    if (transfer.status !== 'IN_TRANSIT') throw new BadRequestException('Phiếu chuyển kho đã nhận');
    await this.assertPeriodOpen(user.tenantId, new Date(), transfer.toBranchId);
    return this.prisma.$transaction(async (tx) => {
      const claimed = await tx.stockTransfer.updateMany({
        where: { id, tenantId: user.tenantId, status: 'IN_TRANSIT' },
        data: { status: 'RECEIVED' },
      });
      if (claimed.count === 0) throw new BadRequestException('Phiếu chuyển kho đã nhận');
      const inLines = [];
      for (const line of transfer.lines) {
        const received = dto.lines.find((l) => l.ingredientId === line.ingredientId)?.qtyBase ?? 0;
        inLines.push({
          ingredientId: line.ingredientId,
          qtyBase: received,
          unitCost: toNumber(line.unitCost),
          amount: received * toNumber(line.unitCost),
        });
        await tx.stockTransferLine.update({
          where: { id: line.id },
          data: { receivedQty: received },
        });
        const diff = toNumber(line.qtyBase) - received;
        if (diff !== 0) {
          await this.postDoc(tx, {
            tenantId: user.tenantId,
            branchId: transfer.toBranchId,
            warehouseId: transfer.toWarehouseId,
            docType: 'ADJUST',
            postedBy: user.sub,
            inbound: diff < 0,
            signed: true,
            lines: [
              {
                ingredientId: line.ingredientId,
                qtyBase: -diff,
                unitCost: toNumber(line.unitCost),
                amount: Math.abs(diff) * toNumber(line.unitCost),
              },
            ],
            note: `Chênh lệch nhận chuyển kho ${transfer.id}`,
            refDocId: transfer.outDocId ?? undefined,
          });
        }
      }
      const inDoc = await this.postDoc(tx, {
        tenantId: user.tenantId,
        branchId: transfer.toBranchId,
        warehouseId: transfer.toWarehouseId,
        docType: 'TRANSFER_IN',
        postedBy: user.sub,
        inbound: true,
        lines: inLines,
        refDocId: transfer.outDocId ?? undefined,
      });
      return tx.stockTransfer.update({
        where: { id },
        data: { inDocId: inDoc.id },
        include: { lines: true },
      });
    });
  }

  async listTransfers(user: AuthUser) {
    const ids = scopedBranchIds(user);
    return this.prisma.stockTransfer.findMany({
      where: {
        tenantId: user.tenantId,
        ...(ids ? { OR: [{ fromBranchId: { in: ids } }, { toBranchId: { in: ids } }] } : {}),
      },
      include: { lines: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  async createPurchaseOrder(
    user: AuthUser,
    dto: {
      branchId: string;
      supplierId: string;
      lines: Array<{ ingredientId: string; qty: number; unitName: string; unitCost: number }>;
    },
  ) {
    assertBranchAccess(user, dto.branchId);
    const supplier = await this.prisma.supplier.findFirst({
      where: { id: dto.supplierId, tenantId: user.tenantId },
    });
    if (!supplier) throw new BadRequestException('Nhà cung cấp không hợp lệ');
    for (const line of dto.lines) {
      if (!(line.qty > 0) || line.unitCost < 0) {
        throw new BadRequestException('Số lượng đơn mua phải dương');
      }
    }
    return this.prisma.purchaseOrder.create({
      data: {
        tenantId: user.tenantId,
        branchId: dto.branchId,
        supplierId: dto.supplierId,
        lines: {
          create: dto.lines.map((l) => ({
            tenantId: user.tenantId,
            ingredientId: l.ingredientId,
            qty: l.qty,
            unitName: l.unitName,
            unitCost: l.unitCost,
          })),
        },
      },
      include: { lines: true, supplier: true },
    });
  }

  async receivePurchaseOrder(user: AuthUser, id: string, unpaid = true) {
    const po = await this.prisma.purchaseOrder.findFirst({
      where: { id, tenantId: user.tenantId },
      include: { lines: true, supplier: true },
    });
    if (!po) throw new NotFoundException('Không tìm thấy đơn mua');
    if (po.status === 'RECEIVED') throw new BadRequestException('Đơn mua đã nhận');
    const claimed = await this.prisma.purchaseOrder.updateMany({
      where: { id, tenantId: user.tenantId, status: 'ORDERED' },
      data: { status: 'RECEIVED' },
    });
    if (claimed.count === 0) throw new BadRequestException('Đơn mua đã nhận');
    try {
    const receipt = await this.receive(user, {
      branchId: po.branchId,
      supplierName: po.supplier.name,
      supplierId: po.supplierId,
      unpaid,
      lines: po.lines.map((l) => ({
        ingredientId: l.ingredientId,
        qty: toNumber(l.qty),
        unitName: l.unitName,
        unitCost: toNumber(l.unitCost),
      })),
    });
    return receipt;
    } catch (err) {
      await this.prisma.purchaseOrder.updateMany({
        where: { id, tenantId: user.tenantId, status: 'RECEIVED' },
        data: { status: 'ORDERED' },
      });
      throw err;
    }
  }

  async listPurchaseOrders(user: AuthUser) {
    const ids = scopedBranchIds(user);
    return this.prisma.purchaseOrder.findMany({
      where: { tenantId: user.tenantId, ...(ids ? { branchId: { in: ids } } : {}) },
      include: { lines: true, supplier: true },
      orderBy: { createdAt: 'desc' },
    });
  }
}
