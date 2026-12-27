import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuthUser } from '../../../common/types';
import { requireJwtSecret } from '../../../common/secrets';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    config: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: requireJwtSecret(),
    });
  }

  async validate(payload: AuthUser & { tokenVersion?: number }): Promise<AuthUser> {
    const employee = await this.prisma.employee.findFirst({
      where: { id: payload.sub, tenantId: payload.tenantId, isActive: true },
      include: { employeeBranches: true },
    });
    if (!employee || employee.tokenVersion !== (payload.tokenVersion ?? 0)) {
      throw new UnauthorizedException('Phiên đăng nhập không hợp lệ');
    }
    return {
      sub: employee.id,
      tenantId: employee.tenantId,
      roleCode: employee.roleCode,
      branchIds: employee.employeeBranches.map((b) => b.branchId),
    };
  }
}
