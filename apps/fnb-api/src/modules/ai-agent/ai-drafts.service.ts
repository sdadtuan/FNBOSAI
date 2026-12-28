import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AiDraftStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthUser } from '../../common/types';
import { assertBranchAccess } from '../../common/branch-scope';
import { EntitlementsService, subscriptionReadOnly } from '../saas/entitlements.service';
import { assertDraftApprove, draftsListWhere } from './ai-access';

const DRAFT_TTL_DAYS = 7;

@Injectable()
export class AiDraftsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly entitlements: EntitlementsService,
  ) {}

  async expireStale(tenantId: string) {
    await this.prisma.aiActionDraft.updateMany({
      where: { tenantId, status: 'PENDING', expiresAt: { lt: new Date() } },
      data: { status: 'EXPIRED' },
    });
  }

  async list(user: AuthUser, status?: AiDraftStatus) {
    await this.expireStale(user.tenantId);
    return this.prisma.aiActionDraft.findMany({
      where: { tenantId: user.tenantId, ...(status ? { status } : {}), ...draftsListWhere(user) },
      orderBy: { createdByAiAt: 'desc' },
      take: 50,
    });
  }

  async create(
    tenantId: string,
    input: {
      branchId?: string;
      draftType: import('@prisma/client').AiDraftType;
      payloadJson: object;
      reason: string;
      sourceRefsJson?: object;
    },
  ) {
    const expiresAt = new Date(Date.now() + DRAFT_TTL_DAYS * 86_400_000);
    return this.prisma.aiActionDraft.create({
      data: {
        tenantId,
        branchId: input.branchId ?? null,
        draftType: input.draftType,
        payloadJson: input.payloadJson,
        reason: input.reason,
        sourceRefsJson: input.sourceRefsJson,
        expiresAt,
      },
    });
  }

  private async reviewTx(user: AuthUser, id: string, action: 'AI_DRAFT_APPROVE' | 'AI_DRAFT_REJECT', note: string | undefined, next: 'APPROVED' | 'REJECTED') {
    const ent = await this.entitlements.forTenant(user.tenantId);
    if (ent.readOnly) throw subscriptionReadOnly();

    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM ai_action_drafts WHERE id = ${id} AND tenant_id = ${user.tenantId} FOR UPDATE
      `;
      if (!locked.length) throw new NotFoundException('Không tìm thấy đề xuất');
      const draft = await tx.aiActionDraft.findFirstOrThrow({ where: { id, tenantId: user.tenantId } });
      if (draft.branchId) assertBranchAccess(user, draft.branchId);
      assertDraftApprove(user, draft.draftType, draft.branchId);
      if (draft.status === 'EXPIRED' || draft.expiresAt < new Date() || draft.status !== 'PENDING') {
        if (draft.status === 'PENDING' && draft.expiresAt < new Date()) {
          await tx.aiActionDraft.update({ where: { id }, data: { status: 'EXPIRED' } });
        }
        throw new ForbiddenException('Đề xuất không còn ở trạng thái chờ duyệt hoặc đã quá hạn.');
      }
      const log = await tx.auditLog.create({
        data: {
          tenantId: user.tenantId,
          branchId: draft.branchId,
          actorId: user.sub,
          action,
          entityType: 'AiActionDraft',
          entityId: id,
          afterJson: { draftType: draft.draftType, note },
        },
      });
      return tx.aiActionDraft.update({
        where: { id },
        data: {
          status: next,
          reviewedById: user.sub,
          reviewedAt: new Date(),
          reviewNote: note,
          auditLogId: log.id,
        },
      });
    });
  }

  async approve(user: AuthUser, id: string, note?: string) {
    await this.expireStale(user.tenantId);
    return this.reviewTx(user, id, 'AI_DRAFT_APPROVE', note, 'APPROVED');
  }

  async reject(user: AuthUser, id: string, note: string) {
    await this.expireStale(user.tenantId);
    return this.reviewTx(user, id, 'AI_DRAFT_REJECT', note, 'REJECTED');
  }
}