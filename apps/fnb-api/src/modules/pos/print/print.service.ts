import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrintJobType, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import { AuthUser } from '../../../common/types';
import { assertBranchAccess, scopedBranchIds } from '../../../common/branch-scope';
import { toNumber } from '../../../common/money';
import { isLocalOrTest } from '../../../common/secrets';
import { createHash } from 'crypto';

@Injectable()
export class PrintService {
  failNextEnqueue = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async enqueueForPaidOrder(orderId: string, tenantId: string) {
    if (this.failNextEnqueue && isLocalOrTest()) {
      this.failNextEnqueue = false;
      throw new Error('Không tạo được lệnh in');
    }
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, tenantId },
      include: {
        lines: { include: { options: true } },
        payments: true,
        branch: true,
      },
    });
    if (!order) throw new NotFoundException('Không tìm thấy đơn');
    const existing = await this.prisma.printJob.count({
      where: { tenantId, orderId, isReprint: false },
    });
    if (existing > 0) return this.listByOrder(tenantId, order.id);

    const printers = await this.prisma.printer.findMany({
      where: { tenantId, branchId: order.branchId, isActive: true },
    });
    const pick = (type: PrintJobType) => printers.find((p) => p.type === type)?.id ?? null;

    const receiptPayload = {
      title: 'HOÁ ĐƠN',
      reprint: false,
      orderNo: order.orderNo,
      branchName: order.branch.name,
      orderType: order.orderType,
      lines: order.lines.map((l) => ({
        name: l.itemName,
        size: l.variantName,
        qty: l.qty,
        unitPrice: toNumber(l.unitPrice),
        lineTotal: toNumber(l.lineTotal),
        options: l.options.map((o) => o.nameSnapshot),
      })),
      subtotal: toNumber(order.subtotal),
      discountTotal: toNumber(order.discountTotal),
      taxTotal: toNumber(order.taxTotal),
      grandTotal: toNumber(order.grandTotal),
      payments: order.payments.map((p) => ({
        method: p.method,
        amount: toNumber(p.amount),
        changeAmount: toNumber(p.changeAmount),
      })),
    };

    const barPayload = {
      title: 'PHIẾU PHA CHẾ',
      reprint: false,
      orderNo: order.orderNo,
      lines: order.lines.map((l) => ({
        name: l.itemName,
        size: l.variantName,
        qty: l.qty,
        sugar: l.options.find((o) => o.groupName === 'Mức đường')?.nameSnapshot ?? '',
        ice: l.options.find((o) => o.groupName === 'Mức đá')?.nameSnapshot ?? '',
        toppings: l.options.filter((o) => o.groupName === 'Topping').map((o) => o.nameSnapshot),
        note: l.note,
      })),
    };

    const jobs: Prisma.PrintJobCreateManyInput[] = [
      {
        tenantId,
        branchId: order.branchId,
        printerId: pick('RECEIPT'),
        orderId: order.id,
        jobType: 'RECEIPT',
        payloadJson: receiptPayload,
      },
      {
        tenantId,
        branchId: order.branchId,
        printerId: pick('BAR'),
        orderId: order.id,
        jobType: 'BAR',
        payloadJson: barPayload,
      },
    ];

    let seq = 0;
    const totalCups = order.lines.reduce((s, l) => s + l.qty, 0);
    for (const line of order.lines) {
      for (let i = 0; i < line.qty; i++) {
        seq += 1;
        jobs.push({
          tenantId,
          branchId: order.branchId,
          printerId: pick('LABEL'),
          orderId: order.id,
          jobType: 'LABEL',
          payloadJson: {
            title: 'TEM LY',
            reprint: false,
            seq,
            total: totalCups,
            orderNo: order.orderNo,
            itemName: line.itemName,
            size: line.variantName,
            sugar: line.options.find((o) => o.groupName === 'Mức đường')?.nameSnapshot ?? '',
            ice: line.options.find((o) => o.groupName === 'Mức đá')?.nameSnapshot ?? '',
            toppings: line.options.filter((o) => o.groupName === 'Topping').map((o) => o.nameSnapshot),
          },
        });
      }
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${order.id} AND tenant_id = ${tenantId} FOR UPDATE`;
      const already = await tx.printJob.count({
        where: { tenantId, orderId: order.id, isReprint: false },
      });
      if (already > 0) return;
      await tx.printJob.createMany({ data: jobs });
    });
    if (process.env.PRINT_SIMULATOR === '1') {
      await this.processSimulator(tenantId, order.id);
    }
    return this.listByOrder(tenantId, order.id);
  }

  async processSimulator(tenantId: string, orderId: string, fail = false) {
    const jobs = await this.prisma.printJob.findMany({
      where: {
        tenantId,
        orderId,
        status: fail ? { in: ['QUEUED', 'FAILED', 'DONE'] } : { in: ['QUEUED', 'FAILED'] },
      },
    });
    for (const job of jobs) {
      if (fail) {
        await this.prisma.printJob.update({
          where: { id: job.id },
          data: { status: 'FAILED', attempts: { increment: 1 }, lastError: 'Máy in giả lập lỗi' },
        });
      } else {
        await this.prisma.printJob.update({
          where: { id: job.id },
          data: { status: 'DONE', attempts: { increment: 1 }, lastError: null },
        });
      }
    }
  }

  async listByOrder(tenantId: string, orderId: string, user?: AuthUser) {
    const order = await this.prisma.order.findFirst({ where: { id: orderId, tenantId } });
    if (!order) throw new NotFoundException('Không tìm thấy đơn');
    if (user) assertBranchAccess(user, order.branchId);
    return this.prisma.printJob.findMany({
      where: { tenantId, orderId },
      orderBy: { createdAt: 'asc' },
    });
  }

  async list(user: AuthUser, branchId?: string) {
    if (branchId) assertBranchAccess(user, branchId);
    const ids = scopedBranchIds(user);
    return this.prisma.printJob.findMany({
      where: {
        tenantId: user.tenantId,
        ...(branchId ? { branchId } : ids ? { branchId: { in: ids } } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  async reprint(user: AuthUser, jobId: string) {
    const job = await this.prisma.printJob.findFirst({
      where: { id: jobId, tenantId: user.tenantId },
    });
    if (!job) throw new NotFoundException('Không tìm thấy lệnh in');
    assertBranchAccess(user, job.branchId);
    const payload = {
      ...(job.payloadJson as Record<string, unknown>),
      reprint: true,
      mark: 'IN LẠI',
    };
    const created = await this.prisma.printJob.create({
      data: {
        tenantId: user.tenantId,
        branchId: job.branchId,
        printerId: job.printerId,
        orderId: job.orderId,
        jobType: job.jobType,
        payloadJson: payload,
        isReprint: true,
        status: 'QUEUED',
      },
    });
    await this.audit.append({
      tenantId: user.tenantId,
      branchId: job.branchId,
      actorId: user.sub,
      action: 'PRINT_REPRINT',
      entityType: 'PrintJob',
      entityId: created.id,
      afterJson: { originalJobId: job.id, jobType: job.jobType },
    });
    if (process.env.PRINT_SIMULATOR === '1') {
      await this.prisma.printJob.update({
        where: { id: created.id },
        data: { status: 'DONE', attempts: 1 },
      });
    }
    return this.prisma.printJob.findFirst({ where: { id: created.id, tenantId: user.tenantId } });
  }

  async enqueueKitchenByBatch(user: AuthUser, orderId: string, batchId: string) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, tenantId: user.tenantId },
      include: { lines: true, branch: true },
    });
    if (!order) return [];
    const tickets = await this.prisma.kitchenTicket.findMany({
      where: { tenantId: user.tenantId, orderId, batchId },
      include: { station: true, lines: { include: { orderLine: true } } },
    });
    const printers = await this.prisma.printer.findMany({
      where: { tenantId: user.tenantId, branchId: order.branchId, isActive: true },
    });
    const kitchenPrinter = printers.find((p) => p.type === 'BAR')?.id ?? null;
    const jobs = [];
    for (const t of tickets) {
      jobs.push({
        tenantId: user.tenantId,
        branchId: order.branchId,
        printerId: kitchenPrinter,
        orderId,
        jobType: 'KITCHEN' as PrintJobType,
        payloadJson: {
          title: `PHIẾU BẾP — ${t.station.name}`,
          orderNo: order.orderNo,
          station: t.station.code,
          batchId,
          lines: t.lines.map((l) => ({
            name: l.orderLine.itemName,
            qty: l.qty,
            note: l.orderLine.note,
          })),
        },
      });
    }
    if (jobs.length) await this.prisma.printJob.createMany({ data: jobs });
    return jobs;
  }

  async enqueueInterimBill(user: AuthUser, orderId: string) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, tenantId: user.tenantId },
      include: { lines: { include: { options: true } }, branch: true },
    });
    if (!order) throw new NotFoundException('Không tìm thấy đơn');
    const printers = await this.prisma.printer.findMany({
      where: { tenantId: user.tenantId, branchId: order.branchId, isActive: true },
    });
    const printerId = printers.find((p) => p.type === 'RECEIPT')?.id ?? null;
    await this.prisma.printJob.create({
      data: {
        tenantId: user.tenantId,
        branchId: order.branchId,
        printerId,
        orderId,
        jobType: 'RECEIPT',
        payloadJson: {
          title: 'TẠM TÍNH',
          orderNo: order.orderNo,
          branchName: order.branch.name,
          grandTotal: toNumber(order.grandTotal),
          lines: order.lines.map((l) => ({ name: l.itemName, qty: l.qty, lineTotal: toNumber(l.lineTotal) })),
        },
      },
    });
  }

  async simulateFail(user: AuthUser, orderId: string) {
    if (!isLocalOrTest()) {
      throw new ForbiddenException('Giả lập lỗi in chỉ bật ở môi trường test/local');
    }
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, tenantId: user.tenantId },
    });
    if (!order) throw new NotFoundException('Không tìm thấy đơn');
    assertBranchAccess(user, order.branchId);
    await this.processSimulator(user.tenantId, orderId, true);
    return this.listByOrder(user.tenantId, orderId);
  }

  async resolveBridge(token?: string) {
    if (!token) throw new ForbiddenException('Nguồn in không được xác thực');
    const hash = createHash('sha256').update(token).digest('hex');
    const device = await this.prisma.device.findFirst({
      where: { type: 'PRINT_BRIDGE', isActive: true, tokenHash: hash },
    });
    if (!device) throw new ForbiddenException('Nguồn in không được xác thực');
    return device;
  }

  async pendingForBridge(token: string | undefined, branchId?: string) {
    const device = await this.resolveBridge(token);
    if (branchId && branchId !== device.branchId) {
      throw new ForbiddenException('Token in không thuộc chi nhánh này');
    }
    return this.prisma.printJob.findMany({
      where: {
        tenantId: device.tenantId,
        branchId: device.branchId,
        status: { in: ['QUEUED', 'FAILED'] },
      },
      orderBy: { createdAt: 'asc' },
      take: 50,
    });
  }

  async ackBridge(
    token: string | undefined,
    jobId: string,
    ok: boolean,
    error?: string,
    fallbackPrinterId?: string,
  ) {
    const device = await this.resolveBridge(token);
    const job = await this.prisma.printJob.findFirst({
      where: { id: jobId, tenantId: device.tenantId, branchId: device.branchId },
    });
    if (!job) throw new NotFoundException('Không tìm thấy lệnh in');
    if (ok) {
      return this.prisma.printJob.update({
        where: { id: jobId },
        data: { status: 'DONE', attempts: { increment: 1 }, lastError: null },
      });
    }
    if (fallbackPrinterId) {
      const fallback = await this.prisma.printer.findFirst({
        where: {
          id: fallbackPrinterId,
          tenantId: job.tenantId,
          branchId: job.branchId,
          isActive: true,
        },
      });
      if (fallback) {
        return this.prisma.printJob.update({
          where: { id: jobId },
          data: {
            printerId: fallback.id,
            status: 'QUEUED',
            attempts: { increment: 1 },
            lastError: error ?? 'Chuyển máy in dự phòng',
          },
        });
      }
    }
    return this.prisma.printJob.update({
      where: { id: jobId },
      data: {
        status: 'FAILED',
        attempts: { increment: 1 },
        lastError: error ?? 'In thất bại',
      },
    });
  }
}
