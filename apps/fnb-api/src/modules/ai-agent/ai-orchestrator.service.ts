import { BadRequestException, Injectable } from '@nestjs/common';
import { AiMessageRole, AiUsageStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthUser } from '../../common/types';
import { EntitlementsService } from '../saas/entitlements.service';
import { maskPii } from './pii-mask';
import { assertCopilotRole, resolveBranchScope } from './ai-access';
import { AiBudgetService } from './ai-budget.service';
import { AiToolsService, AiToolResult } from './ai-tools.service';
import { pickTools } from './ai-intent';
import { resolveRangeFromMessage } from './ai-period';
import { readAiConfig } from './ai-config';
import { LlmAdapter } from './llm.adapter';

@Injectable()
export class AiOrchestratorService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly entitlements: EntitlementsService,
    private readonly budget: AiBudgetService,
    private readonly tools: AiToolsService,
    private readonly llm: LlmAdapter,
  ) {}

  listConversations(user: AuthUser) {
    return this.prisma.aiConversation.findMany({
      where: { tenantId: user.tenantId, userId: user.sub },
      orderBy: { lastMessageAt: 'desc' },
      take: 30,
    });
  }

  async chat(user: AuthUser, input: { message: string; conversationId?: string; branchId?: string }) {
    const ent = await this.entitlements.forTenant(user.tenantId);
    assertCopilotRole(user, ent.isPlatform);
    if (!ent.features.AI_AGENT) {
      return this.fallbackReply(user, input, 'DISABLED', 'Module AI Agent chưa được bật trên gói của bạn.');
    }
    const gate = await this.budget.assertCanSpend(user.tenantId);
    if (!gate.ok) {
      return this.fallbackReply(user, input, gate.status, gate.message, gate.snap);
    }

    const maskedUser = maskPii(input.message.trim());
    if (!maskedUser) throw new BadRequestException('Tin nhắn trống');

    let conversationBranchId: string | null = null;
    if (input.branchId) {
      const branch = await this.prisma.branch.findFirst({
        where: { id: input.branchId, tenantId: user.tenantId },
      });
      if (!branch) throw new BadRequestException('Chi nhánh không hợp lệ');
      resolveBranchScope(user, input.branchId);
      conversationBranchId = input.branchId;
    }

    const toolBranchScope = resolveBranchScope(user, input.branchId);

    let conversationId = input.conversationId;
    if (conversationId) {
      const conv = await this.prisma.aiConversation.findFirst({
        where: { id: conversationId, tenantId: user.tenantId, userId: user.sub },
      });
      if (!conv) throw new BadRequestException('Hội thoại không hợp lệ');
    } else {
      const conv = await this.prisma.aiConversation.create({
        data: {
          tenantId: user.tenantId,
          userId: user.sub,
          branchId: conversationBranchId,
          title: maskedUser.slice(0, 80),
        },
      });
      conversationId = conv.id;
    }

    await this.prisma.aiMessage.create({
      data: { tenantId: user.tenantId, conversationId, role: AiMessageRole.USER, content: maskedUser },
    });

    const started = Date.now();
    const toolNames = pickTools(maskedUser);
    const range = resolveRangeFromMessage(maskedUser);
    const toolResults: AiToolResult[] = [];
    for (const name of toolNames) {
      try {
        toolResults.push(await this.tools.run(user, name, toolBranchScope, range.from, range.to));
      } catch {
        toolResults.push({ tool: name, hasData: false, summary: 'Bạn không có quyền xem loại số liệu này.', data: null, sources: [] });
      }
    }

    const cfg = readAiConfig();
    let answer: string;
    let status: AiUsageStatus = 'OK';
    let promptTokens = 0;
    let completionTokens = 0;
    let model = cfg.mode === 'mock' ? 'mock-grounded' : cfg.model;

    try {
      if (cfg.mode === 'mock') {
        answer = this.composeMockAnswer(toolResults);
        promptTokens = Math.max(30, maskedUser.length / 4);
        completionTokens = Math.max(20, answer.length / 4);
      } else {
        const system = 'Bạn là trợ lý vận hành F&B. Chỉ dùng số liệu trong phần TOOL, không suy đoán. Trả lời tiếng Việt ngắn gọn.';
        const toolBlock = maskPii(toolResults.map((t) => `[${t.tool}] ${t.summary}`).join('\n'));
        const llm = await this.llm.complete([
          { role: 'system', content: system },
          { role: 'user', content: `${maskedUser}\n\nTOOL:\n${toolBlock}` },
        ]);
        answer = llm.text || this.composeMockAnswer(toolResults);
        promptTokens = llm.promptTokens;
        completionTokens = llm.completionTokens;
        model = llm.model;
      }
    } catch {
      status = 'FALLBACK';
      answer = `Trợ lý AI tạm không phản hồi được. Số liệu từ hệ thống:\n${toolResults.map((t) => `• ${t.summary}`).join('\n')}`;
    }

    const sources = toolResults.flatMap((t) => t.sources);
    const grounded = toolResults.every((t) => !t.hasData || t.summary.length > 0);

    await this.prisma.aiMessage.create({
      data: {
        tenantId: user.tenantId,
        conversationId,
        role: AiMessageRole.ASSISTANT,
        content: answer,
        sourcesJson: sources,
        groundedCheck: grounded,
        toolCallsJson: toolResults.map((t) => ({ tool: t.tool, hasData: t.hasData })),
      },
    });
    await this.prisma.aiConversation.update({
      where: { id: conversationId },
      data: { lastMessageAt: new Date() },
    });

    await this.budget.recordUsage({
      tenantId: user.tenantId,
      userId: user.sub,
      featureCode: 'COPILOT_CHAT',
      model,
      promptTokens,
      completionTokens,
      latencyMs: Date.now() - started,
      status,
      maskedPrompt: maskedUser,
      toolsCalled: toolNames,
    });

    const snap = await this.budget.snapshot(user.tenantId);
    return {
      conversationId,
      answer,
      sources,
      budget: snap,
      tools: toolResults.map((t) => ({ tool: t.tool, summary: t.summary, hasData: t.hasData })),
      status,
    };
  }

  private composeMockAnswer(toolResults: AiToolResult[]) {
    const parts = toolResults.map((t) => (t.hasData ? t.summary : `${t.summary}`));
    if (toolResults.every((t) => !t.hasData)) return parts.join(' ') || 'chưa có dữ liệu';
    return parts.join('\n');
  }

  private async fallbackReply(
    user: AuthUser,
    input: { message: string; conversationId?: string; branchId?: string },
    status: AiUsageStatus,
    message: string,
    budget?: Awaited<ReturnType<AiBudgetService['snapshot']>>,
  ) {
    await this.budget.recordUsage({
      tenantId: user.tenantId,
      userId: user.sub,
      featureCode: 'COPILOT_CHAT',
      model: 'fallback',
      promptTokens: 0,
      completionTokens: 0,
      latencyMs: 0,
      status,
      maskedPrompt: maskPii(input.message),
      toolsCalled: [],
    });
    return {
      conversationId: input.conversationId ?? null,
      answer: message,
      sources: [],
      budget: budget ?? (await this.budget.snapshot(user.tenantId)),
      tools: [],
      status,
    };
  }
}