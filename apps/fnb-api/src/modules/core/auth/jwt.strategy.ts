import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuthUser } from '../../../common/types';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    config: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: config.get<string>('JWT_SECRET') || 'change-me-fnbosai-jwt-dev-only',
    });
  }

  async validate(payload: AuthUser): Promise<AuthUser> {
    const employee = await this.prisma.employee.findFirst({
      where: { id: payload.sub, tenantId: payload.tenantId, isActive: true },
      include: { employeeBranches: true },
    });
    if (!employee) {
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
