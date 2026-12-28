import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AiDraftStatus, AiDraftType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthUser } from '../../common/types';
import { AuditService } from '../core/audit/audit.service';
import { EntitlementsService, subscriptionReadOnly } from '../saas/entitlements.service';
import { canApproveDraft } from './ai-access';

const DRAFT_TTL_DAYS = 7;

@Injectable()
export class AiDraftsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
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
      where: { tenantId: user.tenantId, ...(status ? { status } : {}) },
      orderBy: { createdByAiAt: 'desc' },
      take: 50,
    });
  }

  async create(
    tenantId: string,
    input: {
      branchId?: string;
      draftType: AiDraftType;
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

  private async assertReviewable(user: AuthUser, id: string) {
    await this.expireStale(user.tenantId);
    const ent = await this.entitlements.forTenant(user.tenantId);
    if (ent.readOnly) throw subscriptionReadOnly();
    if (!canApproveDraft(user.roleCode)) {
      throw new ForbiddenException({ code: 'AI_DRAFT_FORBIDDEN', message: 'Bạn không có quyền duyệt đề xuất AI.' });
    }
    const draft = await this.prisma.aiActionDraft.findFirst({ where: { id, tenantId: user.tenantId } });
    if (!draft) throw new NotFoundException('Không tìm thấy đề xuất');
    if (draft.status === 'EXPIRED' || draft.expiresAt < new Date()) {
      await this.prisma.aiActionDraft.update({ where: { id }, data: { status: 'EXPIRED' } });
      throw new ForbiddenException('Đề xuất đã quá hạn 7 ngày.');
    }
    if (draft.status !== 'PENDING') throw new ForbiddenException('Đề xuất không còn ở trạng thái chờ duyệt.');
    return draft;
  }

  async approve(user: AuthUser, id: string, note?: string) {
    const draft = await this.assertReviewable(user, id);
    const log = await this.audit.append({
      tenantId: user.tenantId,
      branchId: draft.branchId ?? undefined,
      actorId: user.sub,
      action: 'AI_DRAFT_APPROVE',
      entityType: 'AiActionDraft',
      entityId: id,
      afterJson: { draftType: draft.draftType, note },
    });
    return this.prisma.aiActionDraft.update({
      where: { id },
      data: {
        status: 'APPROVED',
        reviewedById: user.sub,
        reviewedAt: new Date(),
        reviewNote: note,
        auditLogId: log.id,
      },
    });
  }

  async reject(user: AuthUser, id: string, note: string) {
    const draft = await this.assertReviewable(user, id);
    const log = await this.audit.append({
      tenantId: user.tenantId,
      branchId: draft.branchId ?? undefined,
      actorId: user.sub,
      action: 'AI_DRAFT_REJECT',
      entityType: 'AiActionDraft',
      entityId: id,
      afterJson: { draftType: draft.draftType, note },
    });
    return this.prisma.aiActionDraft.update({
      where: { id },
      data: {
        status: 'REJECTED',
        reviewedById: user.sub,
        reviewedAt: new Date(),
        reviewNote: note,
        auditLogId: log.id,
      },
    });
  }
}