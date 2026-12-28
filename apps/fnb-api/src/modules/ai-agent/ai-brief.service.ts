import { Injectable } from '@nestjs/common';
import { AiBriefPeriodType, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthUser } from '../../common/types';
import { AiToolsService } from './ai-tools.service';
import { assertBriefBranch, briefListBranchFilter } from './ai-access';
import { vnDateKey } from './ai-period';

@Injectable()
export class AiBriefService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tools: AiToolsService,
  ) {}

  async generate(user: AuthUser, periodType: AiBriefPeriodType = 'DAILY', branchId?: string) {
    assertBriefBranch(user, branchId);
    const today = vnDateKey();
    const from =
      periodType === 'WEEKLY'
        ? vnDateKey(new Date(Date.now() - 6 * 86_400_000))
        : today;
    const scope = branchId ?? undefined;
    const [rev, top, cash, openAlerts] = await Promise.all([
      this.tools.run(user, 'revenue', scope, from, today),
      this.tools.run(user, 'top_items', scope, from, today),
      this.tools.run(user, 'cash', scope, from, today),
      this.prisma.aiAnomalyAlert.count({
        where: { tenantId: user.tenantId, status: 'OPEN', ...(branchId ? { branchId } : briefListBranchFilter(user)) },
      }),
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
        periodStart: new Date(`${from}T00:00:00+07:00`),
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

    return this.toView(brief);
  }

  private toView(brief: {
    id: string;
    periodType: AiBriefPeriodType;
    periodStart: Date;
    contentMd: string;
    metricsJson: Prisma.JsonValue;
    branchId: string | null;
    createdAt: Date;
  }) {
    const headline = brief.contentMd.split('\n')[0]?.replace(/^#\s*/, '') ?? 'Bản tin vận hành';
    return {
      ...brief,
      headline,
      summaryText: brief.contentMd,
    };
  }

  async list(user: AuthUser, periodType?: AiBriefPeriodType) {
    const branchFilter = briefListBranchFilter(user);
    const rows = await this.prisma.aiBrief.findMany({
      where: {
        tenantId: user.tenantId,
        ...(periodType ? { periodType } : {}),
        ...branchFilter,
      },
      orderBy: { createdAt: 'desc' },
      take: 20,
    });
    return rows.map((b) => this.toView(b));
  }
}