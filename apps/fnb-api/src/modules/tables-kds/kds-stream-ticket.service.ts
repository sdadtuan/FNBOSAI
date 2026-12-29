import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { createHmac, randomBytes, timingSafeEqual } from 'crypto';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthUser } from '../../common/types';
import { assertBranchAccess } from '../../common/branch-scope';

export type StreamKind = 'KDS' | 'POS';

export type StreamTicketCtx = {
  tenantId: string;
  branchId: string;
  stationId?: string;
  userId: string;
  roleCode: string;
  kind: StreamKind;
  exp: number;
};

@Injectable()
export class KdsStreamTicketService {
  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  private secret() {
    const s = this.config.get<string>('JWT_SECRET');
    if (!s) throw new Error('JWT_SECRET required for stream tickets');
    return s;
  }

  async issueKds(user: AuthUser, branchId: string, stationId: string) {
    assertBranchAccess(user, branchId);
    const station = await this.prisma.kitchenStation.findFirst({
      where: { id: stationId, tenantId: user.tenantId, branchId },
    });
    if (!station) throw new ForbiddenException('Trạm không thuộc chi nhánh');
    return this.sign({
      tenantId: user.tenantId,
      branchId,
      stationId,
      userId: user.sub,
      roleCode: user.roleCode,
      kind: 'KDS',
      exp: Date.now() + 55_000,
    });
  }

  async issuePos(user: AuthUser, branchId: string) {
    assertBranchAccess(user, branchId);
    return this.sign({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      roleCode: user.roleCode,
      kind: 'POS',
      exp: Date.now() + 55_000,
    });
  }

  verify(token: string): StreamTicketCtx {
    const [body, sig] = token.split('.');
    if (!body || !sig) throw new UnauthorizedException('Vé stream không hợp lệ');
    const expected = createHmac('sha256', this.secret()).update(body).digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new UnauthorizedException('Vé stream không hợp lệ');
    }
    let parsed: StreamTicketCtx;
    try {
      parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as StreamTicketCtx;
    } catch {
      throw new UnauthorizedException('Vé stream không hợp lệ');
    }
    if (parsed.exp < Date.now()) throw new UnauthorizedException('Vé stream đã hết hạn');
    return parsed;
  }

  private sign(ctx: StreamTicketCtx) {
    const body = Buffer.from(JSON.stringify(ctx)).toString('base64url');
    const sig = createHmac('sha256', this.secret()).update(body).digest('base64url');
    return { ticket: `${body}.${sig}`, expiresAt: new Date(ctx.exp).toISOString() };
  }
}