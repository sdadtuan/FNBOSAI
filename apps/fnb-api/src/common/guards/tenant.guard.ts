import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { AuthUser } from '../types';

@Injectable()
export class TenantGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest();
    const user = request.user as AuthUser | undefined;
    if (!user?.tenantId) {
      throw new ForbiddenException('Thiếu thông tin tenant trong phiên đăng nhập');
    }
    if (user.roleCode === 'SUPER_ADMIN') {
      throw new ForbiddenException(
        'SUPER_ADMIN không truy cập dữ liệu kinh doanh của tenant khi chưa có phiên hỗ trợ',
      );
    }
    // Never trust tenantId from body/query — JWT is the only source.
    if (request.body && typeof request.body === 'object') {
      delete request.body.tenantId;
      delete request.body.tenant_id;
    }
    if (request.query && typeof request.query === 'object') {
      delete request.query.tenantId;
      delete request.query.tenant_id;
    }
    request.tenantId = user.tenantId;
    return true;
  }
}
