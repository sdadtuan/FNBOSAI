import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { KitchenLineStatus, Prisma } from '@prisma/client';
import { randomBytes, randomUUID } from 'crypto';
import { AuthUser, POS_SELL_ROLES } from '../../common/types';
import { assertBranchAccess } from '../../common/branch-scope';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../core/audit/audit.service';
import { AuthService } from '../core/auth/auth.service';
import { InventoryService } from '../inventory/inventory.service';
import { OrdersService } from '../pos/orders/orders.service';
import { PricingService } from '../pos/pricing/pricing.service';
import { ShiftsService } from '../pos/shifts/shifts.service';
import { PrintService } from '../pos/print/print.service';
import { KdsEventsService } from './kds-events.service';
import { toDecimal, toNumber } from '../../common/money';
import { assertStationOnBranch, resolveKitchenStationId } from '../../common/kitchen-station';

const SENDABLE: KitchenLineStatus[] = ['NEW'];
const VOID_WASTE: Record<KitchenLineStatus, number> = {
  NEW: 0,
  HELD: 0,
  SENT: 0,
  IN_PROGRESS: 0.5,
  DONE: 1,
  SERVED: 1,
  VOIDED: 0,
};

@Injectable()
export class TablesKdsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
    private readonly inventory: InventoryService,
    private readonly orders: OrdersService,
    private readonly pricing: PricingService,
    private readonly shifts: ShiftsService,
    private readonly print: PrintService,
    private readonly kdsEvents: KdsEventsService,
  ) {}

  async listAreas(user: AuthUser, branchId: string) {
    assertBranchAccess(user, branchId);
    return this.prisma.area.findMany({
      where: { tenantId: user.tenantId, branchId },
      orderBy: { sortOrder: 'asc' },
    });
  }

  async createArea(user: AuthUser, dto: { branchId: string; code: string; name: string }) {
    assertBranchAccess(user, dto.branchId);
    return this.prisma.area.create({
      data: {
        tenantId: user.tenantId,
        branchId: dto.branchId,
        code: dto.code,
        name: dto.name,
      },
    });
  }

  async listStations(user: AuthUser, branchId: string) {
    assertBranchAccess(user, branchId);
    return this.prisma.kitchenStation.findMany({
      where: { tenantId: user.tenantId, branchId },
      orderBy: { sortOrder: 'asc' },
    });
  }

  async createStation(
    user: AuthUser,
    dto: { branchId: string; code: string; name: string; sortOrder?: number },
  ) {
    assertBranchAccess(user, dto.branchId);
    const code = dto.code.trim().toUpperCase();
    const dup = await this.prisma.kitchenStation.findFirst({
      where: { tenantId: user.tenantId, branchId: dto.branchId, code },
    });
    if (dup) throw new ConflictException('Mã trạm đã tồn tại trên chi nhánh');
    try {
      return await this.prisma.kitchenStation.create({
        data: {
          tenantId: user.tenantId,
          branchId: dto.branchId,
          code,
          name: dto.name.trim(),
          sortOrder: dto.sortOrder ?? 0,
        },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException('Mã trạm đã tồn tại trên chi nhánh');
      }
      throw err;
    }
  }

  async updateStation(
    user: AuthUser,
    stationId: string,
    dto: { name?: string; sortOrder?: number; isActive?: boolean },
  ) {
    const station = await this.prisma.kitchenStation.findFirst({
      where: { id: stationId, tenantId: user.tenantId },
    });
    if (!station) throw new NotFoundException('Không tìm thấy trạm');
    assertBranchAccess(user, station.branchId);
    return this.prisma.kitchenStation.update({
      where: { id: stationId },
      data: {
        name: dto.name?.trim(),
        sortOrder: dto.sortOrder,
        isActive: dto.isActive,
      },
    });
  }

  async markOrderLineServed(user: AuthUser, orderLineId: string) {
    const line = await this.prisma.orderLine.findFirst({
      where: { id: orderLineId, tenantId: user.tenantId },
      include: { order: { select: { branchId: true } } },
    });
    if (!line) throw new NotFoundException('Không tìm thấy dòng món');
    assertBranchAccess(user, line.order.branchId);
    const tl = await this.prisma.kitchenTicketLine.findFirst({
      where: { tenantId: user.tenantId, orderLineId, status: 'DONE' },
      orderBy: { id: 'desc' },
    });
    if (!tl) throw new BadRequestException('Món chưa ở trạng thái xong bếp');
    return this.kdsServeLine(user, tl.id);
  }

  async floorPlan(user: AuthUser, branchId: string) {
    assertBranchAccess(user, branchId);
    const [areas, tables, stations] = await Promise.all([
      this.listAreas(user, branchId),
      this.prisma.diningTable.findMany({
        where: { tenantId: user.tenantId, branchId, isActive: true },
        orderBy: { code: 'asc' },
      }),
      this.listStations(user, branchId),
    ]);
    const openOrders = await this.prisma.order.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        tableId: { not: null },
        status: { in: ['OPEN', 'HELD'] },
      },
      select: {
        id: true,
        tableId: true,
        grandTotal: true,
        awaitingPayment: true,
        createdAt: true,
      },
    });
    const byTable = new Map(openOrders.map((o) => [o.tableId!, o]));
    return {
      areas,
      stations,
      tables: tables.map((t) => {
        const bill = byTable.get(t.id);
        return {
          ...t,
          openOrderId: bill?.id ?? null,
          provisionalTotal: bill ? toNumber(bill.grandTotal) : null,
          awaitingPayment: bill?.awaitingPayment ?? false,
          seatedSince: bill?.createdAt ?? null,
        };
      }),
    };
  }

  async createTable(
    user: AuthUser,
    dto: {
      branchId: string;
      areaId?: string;
      code: string;
      name: string;
      seats?: number;
      posX?: number;
      posY?: number;
    },
  ) {
    assertBranchAccess(user, dto.branchId);
    if (dto.areaId) await this.assertArea(user.tenantId, dto.branchId, dto.areaId);
    return this.prisma.diningTable.create({
      data: {
        tenantId: user.tenantId,
        branchId: dto.branchId,
        areaId: dto.areaId,
        code: dto.code,
        name: dto.name,
        seats: dto.seats ?? 4,
        posX: dto.posX ?? 0,
        posY: dto.posY ?? 0,
        qrToken: randomBytes(24).toString('hex'),
      },
    });
  }

  async regenerateQr(user: AuthUser, tableId: string) {
    const table = await this.requireTable(user, tableId);
    return this.prisma.diningTable.update({
      where: { id: table.id },
      data: { qrToken: randomBytes(24).toString('hex') },
    });
  }

  async openTable(
    user: AuthUser,
    tableId: string,
    dto: { clientOrderId: string; idempotencyKey: string; guestCount?: number },
  ) {
    const table = await this.requireTable(user, tableId);
    assertBranchAccess(user, table.branchId);
    const shift = await this.shifts.requireOpenShift(user.tenantId, table.branchId);
    const branch = await this.prisma.branch.findFirstOrThrow({
      where: { id: table.branchId, tenantId: user.tenantId },
    });
    const orderNo = `${branch.code}-${String((await this.prisma.order.count({ where: { tenantId: user.tenantId, branchId: table.branchId } })) + 1).padStart(4, '0')}-${randomUUID().slice(0, 4)}`;

    try {
      const result = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM tables WHERE id = ${tableId} AND tenant_id = ${user.tenantId} FOR UPDATE`;
        const current = await tx.diningTable.findFirstOrThrow({ where: { id: tableId, tenantId: user.tenantId } });
        const open = await tx.order.findFirst({
          where: {
            tenantId: user.tenantId,
            tableId,
            status: { in: ['OPEN', 'HELD'] },
          },
        });
        if (open) throw new ConflictException('Bàn đang có bill mở (BR-01)');
        if (current.status !== 'EMPTY' && current.status !== 'CLEANING' && current.status !== 'RESERVED') {
          throw new ConflictException('Bàn không ở trạng thái trống');
        }

        const order = await tx.order.create({
          data: {
            tenantId: user.tenantId,
            branchId: table.branchId,
            shiftId: shift.id,
            tableId,
            orderNo,
            clientOrderId: dto.clientOrderId,
            idempotencyKey: dto.idempotencyKey,
            orderType: 'DINE_IN',
            createdById: user.sub,
          },
        });
        await tx.diningTable.update({ where: { id: tableId }, data: { status: 'SERVING' } });
        await tx.tableSession.create({
          data: {
            tenantId: user.tenantId,
            branchId: table.branchId,
            tableId,
            orderId: order.id,
            guestCount: dto.guestCount,
          },
        });
        return order;
      });
      await this.audit.append({
        tenantId: user.tenantId,
        branchId: table.branchId,
        actorId: user.sub,
        action: 'TABLE_OPEN',
        entityType: 'DiningTable',
        entityId: tableId,
        afterJson: { orderId: result.id },
      });
      return this.orders.get(user, result.id);
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const meta = err.meta as { target?: string[] };
        if (meta.target?.includes('orders_one_open_bill_per_table_idx') || meta.target?.includes('table_id')) {
          throw new ConflictException('Bàn đang có bill mở (BR-01)');
        }
      }
      throw err;
    }
  }

  async clearTable(user: AuthUser, tableId: string) {
    const table = await this.requireTable(user, tableId);
    assertBranchAccess(user, table.branchId);
    const open = await this.prisma.order.findFirst({
      where: { tenantId: user.tenantId, tableId, status: { in: ['OPEN', 'HELD'] } },
    });
    if (open) throw new BadRequestException('Bill chưa thanh toán, không dọn bàn');
    const updated = await this.prisma.diningTable.update({
      where: { id: tableId },
      data: { status: 'EMPTY' },
    });
    await this.audit.append({
      tenantId: user.tenantId,
      branchId: table.branchId,
      actorId: user.sub,
      action: 'TABLE_CLEAR',
      entityType: 'DiningTable',
      entityId: tableId,
    });
    return updated;
  }

  async holdLine(user: AuthUser, orderId: string, lineId: string, hold: boolean) {
    const order = await this.requireTableOrder(user, orderId);
    this.assertNotSplitHost(order, 'giữ/bắn món trên bill gốc');
    await this.prisma.orderLine.updateMany({
      where: {
        id: lineId,
        orderId,
        tenantId: user.tenantId,
        kitchenLineStatus: hold ? 'NEW' : 'HELD',
      },
      data: { kitchenLineStatus: hold ? 'HELD' : 'NEW' },
    });
    return this.orders.get(user, orderId);
  }

  async sendKitchen(
    user: AuthUser,
    orderId: string,
    dto: { idempotencyKey: string; lineIds?: string[] },
  ) {
    const order = await this.requireTableOrder(user, orderId);
    this.assertNotSplitHost(order, 'gửi bếp bill gốc đã chia');
    const cached = await this.prisma.kitchenSendBatch.findFirst({
      where: { tenantId: user.tenantId, idempotencyKey: dto.idempotencyKey },
    });
    if (cached) {
      if (cached.orderId !== orderId) throw new ConflictException('Idempotency key đã dùng cho đơn khác');
      return { batchId: cached.id, ticketIds: cached.ticketIdsJson };
    }

    const batchId = randomUUID();
    const out = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId} AND tenant_id = ${user.tenantId} FOR UPDATE`;
      const lines = await tx.orderLine.findMany({
        where: {
          tenantId: user.tenantId,
          orderId,
          ...(dto.lineIds?.length ? { id: { in: dto.lineIds } } : {}),
          kitchenLineStatus: { in: SENDABLE },
        },
      });
      if (!lines.length) throw new BadRequestException('Không có dòng món mới để gửi bếp');

      const byStation = new Map<string, typeof lines>();
      for (const line of lines) {
        const resolved = await resolveKitchenStationId(
          tx,
          user.tenantId,
          order.branchId,
          line.stationId,
        );
        if (!resolved) throw new BadRequestException(`Món ${line.itemName} chưa gán trạm bếp`);
        await assertStationOnBranch(tx, user.tenantId, order.branchId, resolved);
        if (resolved !== line.stationId) {
          await tx.orderLine.update({ where: { id: line.id }, data: { stationId: resolved } });
          line.stationId = resolved;
        }
        const arr = byStation.get(resolved) ?? [];
        arr.push(line);
        byStation.set(resolved, arr);
      }

      const ticketIds: string[] = [];
      let ticketNo =
        (await tx.kitchenTicket.count({ where: { tenantId: user.tenantId, branchId: order.branchId } })) + 1;

      for (const [stationId, stationLines] of byStation) {
        const ticket = await tx.kitchenTicket.create({
          data: {
            tenantId: user.tenantId,
            branchId: order.branchId,
            stationId,
            orderId,
            batchId,
            ticketNo: ticketNo++,
          },
        });
        ticketIds.push(ticket.id);
        for (const line of stationLines) {
          await tx.orderLine.update({
            where: { id: line.id },
            data: {
              kitchenLineStatus: 'SENT',
              kitchenBatchId: batchId,
              kitchenSentAt: new Date(),
            },
          });
          await tx.kitchenTicketLine.create({
            data: {
              tenantId: user.tenantId,
              ticketId: ticket.id,
              orderLineId: line.id,
              qty: line.qty,
              status: 'SENT',
            },
          });
        }
      }

      await tx.kitchenSendBatch.create({
        data: {
          tenantId: user.tenantId,
          orderId,
          idempotencyKey: dto.idempotencyKey,
          ticketIdsJson: ticketIds,
        },
      });
      return { batchId, ticketIds };
    });

    for (const stationId of new Set(
      (
        await this.prisma.kitchenTicket.findMany({
          where: { id: { in: out.ticketIds } },
          select: { stationId: true },
        })
      ).map((t) => t.stationId),
    )) {
      this.kdsEvents.emitKds(user.tenantId, order.branchId, { type: 'SNAPSHOT', stationId });
    }

    try {
      await this.print.enqueueKitchenByBatch(user, orderId, out.batchId);
    } catch {
      /* print bridge optional in tests */
    }

    await this.audit.append({
      tenantId: user.tenantId,
      branchId: order.branchId,
      actorId: user.sub,
      action: 'KITCHEN_SEND',
      entityType: 'Order',
      entityId: orderId,
      afterJson: out,
    });
    return out;
  }

  async voidSentLine(
    user: AuthUser,
    orderId: string,
    lineId: string,
    dto: { reason: string; managerPin: string },
  ) {
    if (!dto.reason?.trim()) throw new BadRequestException('Huỷ món bắt buộc có lý do');
    const order = await this.requireTableOrder(user, orderId);
    await this.auth.verifyManagerPinLimited(user.tenantId, order.branchId, dto.managerPin);

    type WasteLine = {
      menuItemId: string;
      variantId: string | null;
      qty: number;
      itemName: string;
      options: { optionId: string; nameSnapshot: string }[];
    };
    let wasteRatio = 0;
    let wasteLine: WasteLine | null = null;
    let stationId = '';

    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId} AND tenant_id = ${user.tenantId} FOR UPDATE`;
      const locked = await tx.order.findFirst({ where: { id: orderId, tenantId: user.tenantId } });
      if (!locked || !['OPEN', 'HELD'].includes(locked.status)) {
        throw new BadRequestException('Bill không còn mở');
      }
      if (locked.isSplitHost) throw new BadRequestException('Bill đã chia — không huỷ món trên bill gốc');

      const line = await tx.orderLine.findFirst({
        where: { id: lineId, orderId, tenantId: user.tenantId },
        include: { options: true },
      });
      if (!line) throw new NotFoundException('Không tìm thấy dòng món');
      if (line.kitchenLineStatus === 'VOIDED') throw new BadRequestException('Món đã huỷ');
      if (!['SENT', 'IN_PROGRESS', 'DONE'].includes(line.kitchenLineStatus)) {
        throw new BadRequestException('Chỉ huỷ món đã gửi bếp');
      }
      wasteRatio = VOID_WASTE[line.kitchenLineStatus];
      stationId = line.stationId ?? '';
      wasteLine = {
        menuItemId: line.menuItemId,
        variantId: line.variantId,
        qty: line.qty,
        itemName: line.itemName,
        options: line.options.map((o) => ({ optionId: o.optionId, nameSnapshot: o.nameSnapshot })),
      };

      await tx.orderLine.update({
        where: { id: lineId },
        data: { kitchenLineStatus: 'VOIDED', lineTotal: toDecimal(0), unitPrice: toDecimal(0) },
      });
      await tx.kitchenTicketLine.updateMany({
        where: { tenantId: user.tenantId, orderLineId: lineId },
        data: { status: 'VOIDED' },
      });
      await this.orders.recalcInTransaction(tx, user.tenantId, orderId);
    });

    if (wasteRatio > 0 && wasteLine) {
      await this.inventory.kitchenWasteForOrderLine(user, order.branchId, wasteLine, wasteRatio, dto.reason);
    }

    await this.audit.append({
      tenantId: user.tenantId,
      branchId: order.branchId,
      actorId: user.sub,
      action: 'ORDER_LINE_VOID_SENT',
      entityType: 'Order',
      entityId: orderId,
      afterJson: { lineId, wasteRatio, reason: dto.reason },
    });

    this.kdsEvents.emitKds(user.tenantId, order.branchId, {
      type: 'LINE_UPDATED',
      stationId,
      lineId,
    });
    await this.orders.get(user, orderId);
    return { lineId, wasteRatio };
  }

  async interimBill(user: AuthUser, orderId: string) {
    const order = await this.requireTableOrder(user, orderId);
    this.assertNotSplitHost(order, 'tạm tính bill đã chia');
    const unsent = await this.prisma.orderLine.count({
      where: { tenantId: user.tenantId, orderId, kitchenLineStatus: { in: ['NEW', 'HELD'] } },
    });
    if (unsent > 0) throw new BadRequestException('Còn món chưa gửi bếp');
    await this.prisma.$transaction(async (tx) => {
      await tx.order.update({
        where: { id: orderId },
        data: { awaitingPayment: true },
      });
      if (order.tableId) {
        await tx.diningTable.update({
          where: { id: order.tableId },
          data: { status: 'AWAITING_PAYMENT' },
        });
      }
    });
    try {
      await this.print.enqueueInterimBill(user, orderId);
    } catch {
      /* optional */
    }
    return this.orders.get(user, orderId);
  }

  async remakeLine(user: AuthUser, orderId: string, lineId: string, dto: { reason: string }) {
    if (!dto.reason?.trim()) throw new BadRequestException('Remake bắt buộc có lý do');
    const order = await this.requireTableOrder(user, orderId);
    const origin = await this.prisma.orderLine.findFirst({
      where: { id: lineId, orderId, tenantId: user.tenantId },
      include: { options: true },
    });
    if (!origin) throw new NotFoundException('Không tìm thấy dòng món');

    const created = await this.prisma.$transaction(async (tx) => {
      const row = await tx.orderLine.create({
        data: {
          tenantId: user.tenantId,
          orderId,
          menuItemId: origin.menuItemId,
          variantId: origin.variantId,
          itemName: origin.itemName,
          variantName: origin.variantName,
          qty: origin.qty,
          unitPrice: toDecimal(0),
          lineTotal: toDecimal(0),
          isComplimentary: true,
          remakeOfLineId: origin.id,
          stationId: origin.stationId,
          slaMinutes: origin.slaMinutes,
          kitchenLineStatus: 'NEW',
          note: dto.reason,
          options: {
            create: origin.options.map((o) => ({
              tenantId: user.tenantId,
              optionId: o.optionId,
              groupName: o.groupName,
              nameSnapshot: o.nameSnapshot,
              priceDelta: toDecimal(0),
            })),
          },
        },
      });
      return row;
    });

    await this.sendKitchen(user, orderId, {
      idempotencyKey: `remake-${created.id}`,
      lineIds: [created.id],
    });
    await this.inventory.kitchenWasteForOrderLine(user, order.branchId, origin, 1, `Remake: ${dto.reason}`);
    await this.audit.append({
      tenantId: user.tenantId,
      branchId: order.branchId,
      actorId: user.sub,
      action: 'ORDER_LINE_REMAKE',
      entityType: 'Order',
      entityId: orderId,
      afterJson: { originLineId: lineId, newLineId: created.id, reason: dto.reason },
    });
    return this.orders.get(user, orderId);
  }

  async transferTable(user: AuthUser, orderId: string, targetTableId: string) {
    const order = await this.requireTableOrder(user, orderId);
    const target = await this.requireTable(user, targetTableId);
    if (target.branchId !== order.branchId) throw new BadRequestException('Khác chi nhánh');
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId} AND tenant_id = ${user.tenantId} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM tables WHERE id = ${targetTableId} AND tenant_id = ${user.tenantId} FOR UPDATE`;
        const busy = await tx.order.findFirst({
          where: {
            tenantId: user.tenantId,
            tableId: targetTableId,
            status: { in: ['OPEN', 'HELD'] },
          },
        });
        if (busy && busy.id !== orderId) throw new ConflictException('Bàn đích đang có bill — hãy gộp bill');
        if (order.tableId) {
          await tx.diningTable.update({ where: { id: order.tableId }, data: { status: 'EMPTY' } });
        }
        await tx.order.update({ where: { id: orderId }, data: { tableId: targetTableId } });
        await tx.diningTable.update({ where: { id: targetTableId }, data: { status: 'SERVING' } });
        await tx.tableSession.updateMany({
          where: { tenantId: user.tenantId, orderId, closedAt: null },
          data: { tableId: targetTableId },
        });
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException('Bàn đích đang có bill mở (BR-01)');
      }
      throw err;
    }
    await this.audit.append({
      tenantId: user.tenantId,
      branchId: order.branchId,
      actorId: user.sub,
      action: 'ORDER_TRANSFER_TABLE',
      entityType: 'Order',
      entityId: orderId,
      afterJson: { targetTableId },
    });
    return this.orders.get(user, orderId);
  }

  async mergeOrders(user: AuthUser, targetOrderId: string, sourceOrderId: string) {
    if (targetOrderId === sourceOrderId) throw new BadRequestException('Không gộp bill vào chính nó');
    await this.requireTableOrder(user, targetOrderId);
    await this.requireTableOrder(user, sourceOrderId);
    const [firstId, secondId] = [targetOrderId, sourceOrderId].sort();

    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${firstId} AND tenant_id = ${user.tenantId} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${secondId} AND tenant_id = ${user.tenantId} FOR UPDATE`;
      const target = await tx.order.findFirstOrThrow({ where: { id: targetOrderId, tenantId: user.tenantId } });
      const source = await tx.order.findFirstOrThrow({ where: { id: sourceOrderId, tenantId: user.tenantId } });
      if (!target.tableId || !source.tableId) throw new BadRequestException('Đơn không gắn bàn');
      if (!['OPEN', 'HELD'].includes(target.status) || !['OPEN', 'HELD'].includes(source.status)) {
        throw new BadRequestException('Chỉ gộp bill đang mở');
      }
      if (target.isSplitHost || source.isSplitHost) {
        throw new BadRequestException('Không gộp bill đã chia');
      }
      if (target.branchId !== source.branchId || target.shiftId !== source.shiftId) {
        throw new BadRequestException('Chỉ gộp bill cùng chi nhánh và cùng ca');
      }
      await tx.orderLine.updateMany({
        where: { tenantId: user.tenantId, orderId: source.id },
        data: { orderId: target.id },
      });
      await tx.kitchenTicket.updateMany({
        where: { tenantId: user.tenantId, orderId: source.id },
        data: { orderId: target.id },
      });
      await tx.order.update({
        where: { id: source.id },
        data: { status: 'CANCELLED', mergedIntoOrderId: target.id, tableId: null },
      });
      if (source.tableId) {
        await tx.diningTable.update({ where: { id: source.tableId }, data: { status: 'EMPTY' } });
        await tx.tableSession.updateMany({
          where: { tenantId: user.tenantId, orderId: source.id, closedAt: null },
          data: { closedAt: new Date() },
        });
      }
      await this.orders.recalcInTransaction(tx, user.tenantId, target.id);
    });
    await this.audit.append({
      tenantId: user.tenantId,
      branchId: (await this.prisma.order.findFirstOrThrow({ where: { id: targetOrderId } })).branchId,
      actorId: user.sub,
      action: 'ORDER_MERGE',
      entityType: 'Order',
      entityId: targetOrderId,
      afterJson: { sourceOrderId },
    });
    return this.orders.get(user, targetOrderId);
  }

  async splitOrder(
    user: AuthUser,
    orderId: string,
    dto: { lineIds: string[]; clientOrderId: string; idempotencyKey: string },
  ) {
    await this.requireTableOrder(user, orderId);
    const uniqueIds = [...new Set(dto.lineIds)];
    if (!uniqueIds.length) throw new BadRequestException('Không có dòng để tách');

    const branch = await this.prisma.branch.findFirstOrThrow({
      where: { id: (await this.prisma.order.findFirstOrThrow({ where: { id: orderId } })).branchId },
    });
    const childNo = `${branch.code}-S-${randomUUID().slice(0, 8)}`;

    const child = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId} AND tenant_id = ${user.tenantId} FOR UPDATE`;
      const parent = await tx.order.findFirstOrThrow({ where: { id: orderId, tenantId: user.tenantId } });
      if (parent.isSplitHost) throw new BadRequestException('Bill đã chia — không tách dòng thêm');
      const allLines = await tx.orderLine.findMany({ where: { tenantId: user.tenantId, orderId } });
      const moving = allLines.filter((l) => uniqueIds.includes(l.id));
      if (moving.length !== uniqueIds.length) throw new BadRequestException('Có dòng không thuộc bill');
      if (moving.length >= allLines.length) {
        throw new BadRequestException('Phải giữ ít nhất một dòng trên bill gốc');
      }
      const created = await tx.order.create({
        data: {
          tenantId: user.tenantId,
          branchId: parent.branchId,
          shiftId: parent.shiftId,
          tableId: null,
          parentOrderId: parent.id,
          orderNo: childNo,
          clientOrderId: dto.clientOrderId,
          idempotencyKey: dto.idempotencyKey,
          orderType: 'DINE_IN',
          createdById: user.sub,
        },
      });
      await tx.orderLine.updateMany({
        where: { tenantId: user.tenantId, orderId, id: { in: uniqueIds } },
        data: { orderId: created.id },
      });
      await this.orders.recalcInTransaction(tx, user.tenantId, orderId);
      await this.orders.recalcInTransaction(tx, user.tenantId, created.id);
      return created;
    });
    await this.audit.append({
      tenantId: user.tenantId,
      branchId: branch.id,
      actorId: user.sub,
      action: 'ORDER_SPLIT_LINES',
      entityType: 'Order',
      entityId: orderId,
      afterJson: { childOrderId: child.id, lineIds: uniqueIds },
    });
    return { parent: await this.orders.get(user, orderId), child: await this.orders.get(user, child.id) };
  }

  async splitBill(
    user: AuthUser,
    orderId: string,
    mode: 'BY_ITEM' | 'BY_HEAD' | 'BY_AMOUNT',
    parts: number,
    lineIdsPerPart?: string[][],
    amounts?: number[],
  ) {
    await this.requireTableOrder(user, orderId);
    const fresh = await this.orders.get(user, orderId);
    const total = toNumber(fresh.grandTotal);
    if (parts < 2) throw new BadRequestException('Chia ít nhất 2 phần');
    const children: Array<{ clientOrderId: string; idempotencyKey: string; amount: number; lineIds?: string[] }> =
      [];

    if (mode === 'BY_ITEM') {
      if (!lineIdsPerPart?.length || lineIdsPerPart.length !== parts) {
        throw new BadRequestException('BY_ITEM cần danh sách lineIds cho từng phần');
      }
      const seen = new Set<string>();
      let lineSubSum = 0;
      const partSubs: number[] = [];
      for (let i = 0; i < parts; i++) {
        for (const id of lineIdsPerPart[i]) {
          if (seen.has(id)) throw new BadRequestException('Món không được nằm trong nhiều phần');
          seen.add(id);
        }
        const slice = await this.prisma.orderLine.findMany({
          where: { tenantId: user.tenantId, orderId, id: { in: lineIdsPerPart[i] } },
        });
        if (slice.length !== lineIdsPerPart[i].length) {
          throw new BadRequestException('Có dòng không thuộc bill');
        }
        const sub = slice.reduce((s, l) => s + toNumber(l.lineTotal), 0);
        partSubs.push(sub);
        lineSubSum += sub;
      }
      const activeLines = await this.prisma.orderLine.count({
        where: { tenantId: user.tenantId, orderId, kitchenLineStatus: { not: 'VOIDED' } },
      });
      if (seen.size !== activeLines) throw new BadRequestException('BY_ITEM phải phân bổ đủ mọi dòng món');
      let allocated = 0;
      for (let i = 0; i < parts; i++) {
        const amt =
          i === parts - 1 ? total - allocated : Math.floor((total * partSubs[i]) / (lineSubSum || 1));
        allocated += amt;
        children.push({
          clientOrderId: randomUUID(),
          idempotencyKey: randomUUID(),
          amount: amt,
          lineIds: lineIdsPerPart[i],
        });
      }
    } else if (mode === 'BY_HEAD') {
      const base = Math.floor(total / parts);
      let remainder = total - base * parts;
      for (let i = 0; i < parts; i++) {
        const bump = remainder > 0 ? 1 : 0;
        if (bump) remainder -= 1;
        children.push({ clientOrderId: randomUUID(), idempotencyKey: randomUUID(), amount: base + bump });
      }
    } else {
      if (!amounts?.length || amounts.length !== parts) {
        throw new BadRequestException('BY_AMOUNT cần mảng amounts đủ từng phần');
      }
      if (amounts.some((a) => !(a > 0))) throw new BadRequestException('Mỗi phần phải dương');
      if (amounts.reduce((s, a) => s + a, 0) !== total) {
        throw new BadRequestException('Tổng amounts phải bằng grandTotal');
      }
      for (const amt of amounts) {
        children.push({ clientOrderId: randomUUID(), idempotencyKey: randomUUID(), amount: amt });
      }
    }

    const sum = children.reduce((s, c) => s + c.amount, 0);
    if (sum !== total) throw new BadRequestException('Tổng các phần chia không khớp bill gốc');

    const splitGroupId = randomUUID();
    let host: { id: string; tenantId: string; branchId: string; shiftId: string; splitGroupId: string };

    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${orderId} AND tenant_id = ${user.tenantId} FOR UPDATE`;
      const locked = await tx.order.findFirstOrThrow({ where: { id: orderId, tenantId: user.tenantId } });
      if (locked.isSplitHost) throw new ConflictException('Bill đã được chia');
      const unsent = await tx.orderLine.count({
        where: { tenantId: user.tenantId, orderId, kitchenLineStatus: { in: ['NEW', 'HELD'] } },
      });
      if (unsent > 0) throw new BadRequestException('Còn món chưa gửi bếp, không chia bill');
      await tx.order.update({
        where: { id: orderId },
        data: { isSplitHost: true, splitGroupId },
      });
      host = {
        id: locked.id,
        tenantId: locked.tenantId,
        branchId: locked.branchId,
        shiftId: locked.shiftId,
        splitGroupId,
      };
    });

    const createdChildren = [];
    let partNo = 1;
    for (const child of children) {
      const co = await this.createSplitChildOrder(user, host!, child.amount, partNo++);
      createdChildren.push({
        order: await this.orders.get(user, co.id),
        targetAmount: child.amount,
        lineIds: child.lineIds,
      });
    }
    await this.audit.append({
      tenantId: user.tenantId,
      branchId: host!.branchId,
      actorId: user.sub,
      action: 'ORDER_SPLIT_BILL',
      entityType: 'Order',
      entityId: orderId,
      afterJson: { mode, parts, splitGroupId },
    });
    return {
      parentOrderId: orderId,
      splitGroupId,
      parts: createdChildren,
      grandTotal: total,
      parent: await this.orders.get(user, orderId),
    };
  }

  async recordTip(
    user: AuthUser,
    orderId: string,
    dto: { amount: number; pool?: 'PERSONAL' | 'SHARED'; employeeId?: string; note?: string },
  ) {
    if (!(dto.amount > 0)) throw new BadRequestException('Tip phải dương');
    const order = await this.requireTableOrder(user, orderId);
    if (dto.employeeId) {
      const emp = await this.prisma.employee.findFirst({
        where: { id: dto.employeeId, tenantId: user.tenantId },
      });
      if (!emp) throw new BadRequestException('Nhân viên không thuộc cửa hàng');
    }
    const tip = await this.prisma.tip.create({
      data: {
        tenantId: user.tenantId,
        branchId: order.branchId,
        orderId,
        shiftId: order.shiftId,
        amount: toDecimal(dto.amount),
        pool: dto.pool ?? 'PERSONAL',
        employeeId: dto.employeeId,
        note: dto.note,
        createdById: user.sub,
      },
    });
    await this.audit.append({
      tenantId: user.tenantId,
      branchId: order.branchId,
      actorId: user.sub,
      action: 'ORDER_TIP',
      entityType: 'Order',
      entityId: orderId,
      afterJson: { amount: dto.amount, pool: dto.pool ?? 'PERSONAL' },
    });
    return tip;
  }

  async kdsTickets(user: AuthUser, stationId: string) {
    const station = await this.prisma.kitchenStation.findFirst({
      where: { id: stationId, tenantId: user.tenantId },
    });
    if (!station) throw new NotFoundException('Không tìm thấy trạm');
    assertBranchAccess(user, station.branchId);
    return this.prisma.kitchenTicket.findMany({
      where: {
        tenantId: user.tenantId,
        stationId,
        status: { in: ['OPEN', 'IN_PROGRESS'] },
      },
      include: {
        lines: {
          include: {
            orderLine: {
              select: {
                menuItemId: true,
                itemName: true,
                variantName: true,
                note: true,
                slaMinutes: true,
                kitchenSentAt: true,
              },
            },
          },
        },
        order: { select: { orderNo: true, tableId: true } },
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  async kdsAcceptLine(user: AuthUser, ticketLineId: string) {
    return this.kdsTransition(user, ticketLineId, 'IN_PROGRESS', ['SENT']);
  }

  async kdsDoneLine(user: AuthUser, ticketLineId: string) {
    return this.kdsTransition(user, ticketLineId, 'DONE', ['IN_PROGRESS']);
  }

  async kdsServeLine(user: AuthUser, ticketLineId: string) {
    const row = await this.kdsTransition(user, ticketLineId, 'SERVED', ['DONE']);
    await this.prisma.orderLine.updateMany({
      where: { tenantId: user.tenantId, id: row.orderLineId },
      data: { kitchenServedAt: new Date() },
    });
    return row;
  }

  private async kdsTransition(
    user: AuthUser,
    ticketLineId: string,
    to: KitchenLineStatus,
    from: KitchenLineStatus[],
  ) {
    const tl = await this.prisma.kitchenTicketLine.findFirst({
      where: { id: ticketLineId, tenantId: user.tenantId },
      include: { ticket: true },
    });
    if (!tl) throw new NotFoundException('Không tìm thấy dòng KDS');
    assertBranchAccess(user, tl.ticket.branchId);
    if (!from.includes(tl.status)) {
      throw new BadRequestException('Chuyển trạng thái KDS không hợp lệ');
    }
    const now = new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.kitchenTicketLine.update({
        where: { id: ticketLineId },
        data: {
          status: to,
          acceptedAt: to === 'IN_PROGRESS' ? now : undefined,
          doneAt: to === 'DONE' ? now : undefined,
          servedAt: to === 'SERVED' ? now : undefined,
        },
      });
      await tx.orderLine.update({
        where: { id: tl.orderLineId },
        data: {
          kitchenLineStatus: to,
          kitchenDoneAt: to === 'DONE' ? now : undefined,
        },
      });
      return tx.kitchenTicketLine.findFirstOrThrow({
        where: { id: ticketLineId },
        include: { ticket: true },
      });
    });
    this.kdsEvents.emitKds(user.tenantId, tl.ticket.branchId, {
      type: 'LINE_UPDATED',
      stationId: tl.ticket.stationId,
      lineId: tl.orderLineId,
    });
    if (to === 'DONE') {
      const line = await this.prisma.orderLine.findFirst({
        where: { id: tl.orderLineId },
        include: { order: { select: { id: true, tableId: true } } },
      });
      if (line) {
        this.kdsEvents.emitPos(user.tenantId, tl.ticket.branchId, {
          type: 'LINE_READY',
          orderId: line.order.id,
          lineId: line.id,
          itemName: line.itemName,
          tableId: line.order.tableId,
        });
      }
    }
    return updated;
  }

  async markSoldOut(user: AuthUser, menuItemId: string, branchId: string, reason?: string) {
    assertBranchAccess(user, branchId);
    if (!['BARISTA', 'OWNER', 'CHAIN_MANAGER', 'BRANCH_MANAGER', ...POS_SELL_ROLES].includes(user.roleCode)) {
      throw new ForbiddenException('Không có quyền báo hết món');
    }
    const item = await this.prisma.menuItem.findFirst({
      where: { id: menuItemId, tenantId: user.tenantId },
      include: { variants: true },
    });
    if (!item) throw new NotFoundException('Không tìm thấy món');
  const upsertUnavailable = async (variantId: string | null, price: number) => {
      const existing = await this.prisma.branchItemPrice.findFirst({
        where: { tenantId: user.tenantId, branchId, menuItemId: item.id, variantId },
      });
      if (existing) {
        await this.prisma.branchItemPrice.update({ where: { id: existing.id }, data: { isAvailable: false } });
      } else {
        await this.prisma.branchItemPrice.create({
          data: {
            tenantId: user.tenantId,
            branchId,
            menuItemId: item.id,
            variantId,
            price,
            isAvailable: false,
          },
        });
      }
    };
    if (!item.variants.length) {
      await upsertUnavailable(null, toNumber(item.basePrice));
    }
    for (const variant of item.variants) {
      await upsertUnavailable(variant.id, variant.price);
    }
    this.kdsEvents.emitPos(user.tenantId, branchId, {
      type: 'ITEM_SOLD_OUT',
      menuItemId: item.id,
      itemName: item.name,
      cleared: false,
    });
    await this.audit.append({
      tenantId: user.tenantId,
      branchId,
      actorId: user.sub,
      action: 'MENU_SOLD_OUT',
      entityType: 'MenuItem',
      entityId: menuItemId,
      afterJson: { reason },
    });
    return { ok: true };
  }

  async clearSoldOut(user: AuthUser, menuItemId: string, branchId: string) {
    assertBranchAccess(user, branchId);
    const item = await this.prisma.menuItem.findFirst({
      where: { id: menuItemId, tenantId: user.tenantId },
    });
    if (!item) throw new NotFoundException('Không tìm thấy món');
    await this.prisma.branchItemPrice.updateMany({
      where: { tenantId: user.tenantId, branchId, menuItemId },
      data: { isAvailable: true },
    });
    this.kdsEvents.emitPos(user.tenantId, branchId, {
      type: 'ITEM_SOLD_OUT',
      menuItemId: item.id,
      itemName: item.name,
      cleared: true,
    });
    await this.audit.append({
      tenantId: user.tenantId,
      branchId,
      actorId: user.sub,
      action: 'MENU_SOLD_OUT_CLEAR',
      entityType: 'MenuItem',
      entityId: menuItemId,
    });
    return { ok: true };
  }

  async updateTable(
    user: AuthUser,
    tableId: string,
    body: {
      areaId?: string | null;
      name?: string;
      seats?: number;
      shape?: string;
      posX?: number;
      posY?: number;
    },
  ) {
    const table = await this.requireTable(user, tableId);
    assertBranchAccess(user, table.branchId);
    if (body.areaId) await this.assertArea(user.tenantId, table.branchId, body.areaId);
    return this.prisma.diningTable.update({
      where: { id: tableId },
      data: {
        areaId: body.areaId === undefined ? undefined : body.areaId,
        name: body.name,
        seats: body.seats,
        shape: body.shape,
        posX: body.posX,
        posY: body.posY,
      },
    });
  }

  private async createSplitChildOrder(
    user: AuthUser,
    parent: { id: string; tenantId: string; branchId: string; shiftId: string; splitGroupId: string },
    shareAmount: number,
    partNo: number,
  ) {
    const branch = await this.prisma.branch.findFirstOrThrow({
      where: { id: parent.branchId, tenantId: parent.tenantId },
    });
    const orderNo = `${branch.code}-SP${partNo}-${randomUUID().slice(0, 6)}`;
    return this.prisma.order.create({
      data: {
        tenantId: parent.tenantId,
        branchId: parent.branchId,
        shiftId: parent.shiftId,
        parentOrderId: parent.id,
        splitGroupId: parent.splitGroupId,
        splitShareAmount: toDecimal(shareAmount),
        orderNo,
        clientOrderId: randomUUID(),
        idempotencyKey: randomUUID(),
        orderType: 'DINE_IN',
        subtotal: toDecimal(shareAmount),
        grandTotal: toDecimal(shareAmount),
        createdById: user.sub,
      },
    });
  }

  slaState(sentAt: Date | null, slaMinutes: number | null) {
    if (!sentAt || !slaMinutes) return 'OK';
    const elapsedMin = (Date.now() - sentAt.getTime()) / 60_000;
    const ratio = elapsedMin / slaMinutes;
    if (ratio >= 1) return 'RED';
    if (ratio >= 0.8) return 'YELLOW';
    return 'OK';
  }

  private async requireTable(user: AuthUser, tableId: string) {
    const table = await this.prisma.diningTable.findFirst({
      where: { id: tableId, tenantId: user.tenantId },
    });
    if (!table) throw new NotFoundException('Không tìm thấy bàn');
    return table;
  }

  private async assertArea(tenantId: string, branchId: string, areaId: string) {
    const area = await this.prisma.area.findFirst({ where: { id: areaId, tenantId, branchId } });
    if (!area) throw new BadRequestException('Khu vực không thuộc chi nhánh');
  }

  private async requireTableOrder(user: AuthUser, orderId: string) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, tenantId: user.tenantId },
    });
    if (!order?.tableId) throw new BadRequestException('Đơn không gắn bàn');
    if (!['OPEN', 'HELD'].includes(order.status)) {
      throw new BadRequestException('Bill không còn mở');
    }
    assertBranchAccess(user, order.branchId);
    return order;
  }

  private assertNotSplitHost(order: { isSplitHost: boolean }, action: string) {
    if (order.isSplitHost) {
      throw new BadRequestException(`Bill đã chia — không ${action}`);
    }
  }

  assertPosSell(user: AuthUser) {
    if (!POS_SELL_ROLES.includes(user.roleCode) && user.roleCode !== 'BARISTA') {
      throw new ForbiddenException('Không có quyền');
    }
  }
}