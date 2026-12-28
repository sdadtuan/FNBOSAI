import { Injectable } from '@nestjs/common';
import { AiBriefPeriodType, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthUser } from '../../common/types';
import { AiToolsService } from './ai-tools.service';
import { AiAnomalyService } from './ai-anomaly.service';

@Injectable()
export class AiBriefService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tools: AiToolsService,
    private readonly anomalies: AiAnomalyService,
  ) {}

  private today() {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
  }

  async generate(user: AuthUser, periodType: AiBriefPeriodType = 'DAILY', branchId?: string) {
    const today = this.today();
    const from =
      periodType === 'WEEKLY'
        ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date(Date.now() - 6 * 86_400_000))
        : today;
    const [rev, top, cash, openAlerts] = await Promise.all([
      this.tools.run(user, 'revenue', branchId, from, today),
      this.tools.run(user, 'top_items', branchId, from, today),
      this.tools.run(user, 'cash', branchId, from, today),
      this.prisma.aiAnomalyAlert.count({ where: { tenantId: user.tenantId, status: 'OPEN', ...(branchId ? { branchId } : {}) } }),
    ]);

    const actions: string[] = [];
    if (openAlerts > 0) actions.push(`Xử lý ${openAlerts} cảnh báo bất thường đang mở`);
    if (rev.hasData && Number((rev.data as { bills?: number }).bills ?? 0) === 0) actions.push('Kiểm tra vì chưa ghi nhận bill bán trong kỳ');
    if (!cash.hasData) actions.push('Đối soát quỹ ca nếu đã đóng ca');
    while (actions.length < 3) actions.push('Rà soát tồn kho và định lượng BOM cho ca tới');

    const contentMd = [
      `# Bản tin ${periodType === 'DAILY' ? 'ngày' : 'tuần'} ${from}${periodType === 'WEEKLY' ? ` → ${today}` : ''}`,
      '',
      `**Doanh thu:** ${rev.summary}${rev.hasData ? '' : ' (tạm tính)'}`,
      `**Top món:** ${top.summary}`,
      `**Quỹ ca:** ${cash.summary}`,
      `**Cảnh báo mở:** ${openAlerts}`,
      '',
      '### Top 3 việc cần xử lý ngay',
      ...actions.slice(0, 3).map((a, i) => `${i + 1}. ${a}`),
    ].join('\n');

    const brief = await this.prisma.aiBrief.create({
      data: {
        tenantId: user.tenantId,
        branchId: branchId ?? null,
        periodType,
        periodStart: new Date(`${from}T00:00:00.000Z`),
        contentMd,
        metricsJson: { revenue: rev.data, topItems: top.data, cash: cash.data, openAlerts } as Prisma.InputJsonValue,
        channels: ['DASHBOARD'],
      },
    });

    try {
      await this.prisma.outboxEvent.create({
        data: {
          tenantId: user.tenantId,
          eventType: 'AI_BRIEF_READY',
          payloadJson: { briefId: brief.id, periodType },
          status: 'PENDING',
        },
      });
    } catch {
      // Outbox failures must not block brief generation.
    }

    return brief;
  }

  list(user: AuthUser, periodType?: AiBriefPeriodType) {
    return this.prisma.aiBrief.findMany({
      where: { tenantId: user.tenantId, ...(periodType ? { periodType } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 20,
    });
  }
}