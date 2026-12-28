import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthUser } from '../../common/types';

/** Only SUPER_ADMIN accounts of the platform (PTT) tenant may use /api/super-admin. */
@Injectable()
export class PlatformAdminGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const user = request.user as AuthUser | undefined;
    if (!user || user.roleCode !== 'SUPER_ADMIN') {
      throw new ForbiddenException('Chỉ Super Admin của nền tảng được truy cập');
    }
    const tenant = await this.prisma.tenant.findUnique({ where: { id: user.tenantId } });
    if (!tenant?.isPlatform || tenant.status !== 'ACTIVE') {
      throw new ForbiddenException('Chỉ Super Admin của nền tảng được truy cập');
    }
    return true;
  }
}
