import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../core/audit/audit.service';
import { AuthUser } from '../../common/types';

export const SUPPORT_MAX_MINUTES = 480;

@Injectable()
export class SupportSessionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Sessions past their expiry are closed lazily so state is always truthful. */
  private async expireStale(tenantId?: string) {
    await this.prisma.supportSession.updateMany({
      where: { ...(tenantId ? { tenantId } : {}), status: 'ACTIVE', expiresAt: { lt: new Date() } },
      data: { status: 'CLOSED', closedAt: new Date() },
    });
  }

  async listForTenant(tenantId: string) {
    await this.expireStale(tenantId);
    return this.prisma.supportSession.findMany({
      where: { tenantId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }

  async listAll(tenantId?: string) {
    await this.expireStale(tenantId);
    return this.prisma.supportSession.findMany({
      where: tenantId ? { tenantId } : {},
      include: { tenant: { select: { code: true, name: true } } },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }

  async request(
    admin: AuthUser,
    adminEmail: string,
    tenantId: string,
    dto: { reason: string; durationMinutes: number },
  ) {
    const reason = dto.reason?.trim();
    if (!reason || reason.length < 10) {
      throw new BadRequestException('Phải ghi rõ lý do hỗ trợ (tối thiểu 10 ký tự)');
    }
    if (dto.durationMinutes < 5 || dto.durationMinutes > SUPPORT_MAX_MINUTES) {
      throw new BadRequestException(`Thời lượng hỗ trợ từ 5 đến ${SUPPORT_MAX_MINUTES} phút`);
    }
    const tenant = await this.prisma.tenant.findUnique({ where: { id: tenantId } });
    if (!tenant || tenant.isPlatform) throw new NotFoundException('Không tìm thấy tenant');
    const row = await this.prisma.supportSession.create({
      data: {
        tenantId,
        requestedById: admin.sub,
        requestedByEmail: adminEmail,
        reason,
        durationMinutes: dto.durationMinutes,
      },
    });
    await this.audit.append({
      tenantId,
      actorId: admin.sub,
      action: 'SUPPORT_SESSION_REQUEST',
      entityType: 'SupportSession',
      entityId: row.id,
      afterJson: { reason, durationMinutes: dto.durationMinutes, requestedBy: adminEmail },
    });
    return row;
  }

  private async ensure(tenantId: string, id: string) {
    const row = await this.prisma.supportSession.findFirst({ where: { id, tenantId } });
    if (!row) throw new NotFoundException('Không tìm thấy phiên hỗ trợ');
    return row;
  }

  async approve(owner: AuthUser, id: string) {
    const row = await this.ensure(owner.tenantId, id);
    if (row.status !== 'PENDING') throw new BadRequestException('Phiên hỗ trợ không ở trạng thái chờ duyệt');
    const now = new Date();
    const updated = await this.prisma.supportSession.update({
      where: { id },
      data: {
        status: 'ACTIVE',
        approvedById: owner.sub,
        approvedAt: now,
        expiresAt: new Date(now.getTime() + row.durationMinutes * 60_000),
      },
    });
    await this.audit.append({
      tenantId: owner.tenantId,
      actorId: owner.sub,
      action: 'SUPPORT_SESSION_APPROVE',
      entityType: 'SupportSession',
      entityId: id,
      afterJson: { expiresAt: updated.expiresAt?.toISOString() ?? null },
    });
    return updated;
  }

  async reject(owner: AuthUser, id: string) {
    const row = await this.ensure(owner.tenantId, id);
    if (row.status !== 'PENDING') throw new BadRequestException('Phiên hỗ trợ không ở trạng thái chờ duyệt');
    const updated = await this.prisma.supportSession.update({
      where: { id },
      data: { status: 'REJECTED', closedById: owner.sub, closedAt: new Date() },
    });
    await this.audit.append({
      tenantId: owner.tenantId,
      actorId: owner.sub,
      action: 'SUPPORT_SESSION_REJECT',
      entityType: 'SupportSession',
      entityId: id,
    });
    return updated;
  }

  async revoke(owner: AuthUser, id: string) {
    return this.close(owner.tenantId, owner.sub, id, 'SUPPORT_SESSION_REVOKE');
  }

  async closeByAdmin(admin: AuthUser, id: string) {
    const row = await this.prisma.supportSession.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Không tìm thấy phiên hỗ trợ');
    return this.close(row.tenantId, admin.sub, id, 'SUPPORT_SESSION_CLOSE');
  }

  private async close(tenantId: string, actorId: string, id: string, action: string) {
    const row = await this.ensure(tenantId, id);
    if (row.status !== 'ACTIVE' && row.status !== 'PENDING') {
      throw new BadRequestException('Phiên hỗ trợ đã kết thúc');
    }
    const updated = await this.prisma.supportSession.update({
      where: { id },
      data: { status: 'CLOSED', closedById: actorId, closedAt: new Date() },
    });
    await this.audit.append({ tenantId, actorId, action, entityType: 'SupportSession', entityId: id });
    return updated;
  }

  /**
   * BR-22: platform staff may only read tenant business data inside an approved, unexpired
   * session they requested; every access is written to the tenant's own audit log.
   */
  async assertActiveAccess(admin: AuthUser, tenantId: string, resource: string, ip?: string) {
    await this.expireStale(tenantId);
    const session = await this.prisma.supportSession.findFirst({
      where: {
        tenantId,
        status: 'ACTIVE',
        requestedById: admin.sub,
        expiresAt: { gt: new Date() },
      },
      orderBy: { approvedAt: 'desc' },
    });
    if (!session) {
      await this.audit.append({
        tenantId,
        actorId: admin.sub,
        action: 'SUPPORT_DATA_ACCESS_DENIED',
        entityType: 'SupportSession',
        afterJson: { resource },
        ipAddress: ip,
      });
      throw new ForbiddenException({
        statusCode: 403,
        code: 'SUPPORT_SESSION_REQUIRED',
        message:
          'Cần phiên hỗ trợ đang hoạt động (đã được chủ quán duyệt, còn hạn) để xem dữ liệu kinh doanh của tenant',
      });
    }
    await this.audit.append({
      tenantId,
      actorId: admin.sub,
      action: 'SUPPORT_DATA_ACCESS',
      entityType: 'SupportSession',
      entityId: session.id,
      afterJson: { resource, reason: session.reason },
      ipAddress: ip,
    });
    return session;
  }
}
