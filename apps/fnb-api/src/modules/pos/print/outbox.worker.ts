import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { createHash } from 'crypto';
import { PrismaService } from '../../../prisma/prisma.service';
import { PrintService } from './print.service';
import { isLocalOrTest } from '../../../common/secrets';
import { HrmService } from '../../hrm/hrm.service';

@Injectable()
export class OutboxWorker implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly print: PrintService,
    private readonly hrm: HrmService,
  ) {}

  async onModuleInit() {
    if (process.env.SEED_MODE === '1') return;
    await this.ensureLocalBridgeDevices();
    this.timer = setInterval(() => {
      void this.processPending();
    }, 2000);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async processPending() {
    const events = await this.prisma.outboxEvent.findMany({
      where: { status: 'PENDING' },
      orderBy: { createdAt: 'asc' },
      take: 20,
    });
    for (const event of events) {
      const payload = event.payloadJson as { orderId?: string; print?: boolean; payrollRunId?: string };
      try {
        if (event.eventType === 'OrderPaid' && payload.orderId && payload.print !== false) {
          await this.print.enqueueForPaidOrder(payload.orderId, event.tenantId);
        }
        if (event.eventType === 'PayrollLocked' && payload.payrollRunId) {
          await this.hrm.applyPayrollLocked(event.tenantId, payload.payrollRunId);
        }
        await this.prisma.outboxEvent.update({
          where: { id: event.id },
          data: { status: 'SENT', sentAt: new Date(), attempts: { increment: 1 } },
        });
      } catch {
        await this.prisma.outboxEvent.update({
          where: { id: event.id },
          data: { attempts: { increment: 1 } },
        });
      }
    }
  }

  private async ensureLocalBridgeDevices() {
    const token = process.env.PRINT_BRIDGE_TOKEN;
    if (!token || !isLocalOrTest()) return;
    const branches = await this.prisma.branch.findMany({ where: { status: 'ACTIVE' } });
    const byTenant = new Map<string, typeof branches>();
    for (const branch of branches) {
      const list = byTenant.get(branch.tenantId) ?? [];
      list.push(branch);
      byTenant.set(branch.tenantId, list);
    }
    for (const list of byTenant.values()) {
      list.sort((a, b) => a.code.localeCompare(b.code));
      for (const [index, branch] of list.entries()) {
        const raw = index === 0 ? token : `${token}:${branch.id}`;
        const tokenHash = createHash('sha256').update(raw).digest('hex');
        const existing = await this.prisma.device.findFirst({
          where: { tenantId: branch.tenantId, branchId: branch.id, type: 'PRINT_BRIDGE' },
        });
        if (existing) {
          await this.prisma.device.update({ where: { id: existing.id }, data: { tokenHash, isActive: true } });
        } else {
          await this.prisma.device.create({
            data: {
              tenantId: branch.tenantId,
              branchId: branch.id,
              name: `Print bridge ${branch.code}`,
              type: 'PRINT_BRIDGE',
              tokenHash,
            },
          });
        }
      }
    }
  }
}
