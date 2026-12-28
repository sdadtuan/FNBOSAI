import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable, from, switchMap } from 'rxjs';
import { AuthUser } from '../../common/types';
import { EntitlementsService, featureDisabled, subscriptionReadOnly, tenantLocked } from './entitlements.service';
import { featureForPath } from './features';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const READ_ONLY_WRITE_ALLOWED = [/^\/api\/auth(\/|$)/, /^\/api\/support-sessions(\/|$)/];

/**
 * BR-21 server guard. Runs after route guards, so `request.user` is the verified JWT user.
 * Platform (super-admin) routes are governed by their own guard.
 */
@Injectable()
export class SaasPolicyInterceptor implements NestInterceptor {
  constructor(private readonly entitlements: EntitlementsService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const req = context.switchToHttp().getRequest();
    const user = req.user as AuthUser | undefined;
    const path = String(req.originalUrl || req.url || '').split('?')[0];
    if (!user?.tenantId || path.startsWith('/api/super-admin')) return next.handle();

    return from(this.check(user.tenantId, req.method, path, req.query)).pipe(switchMap(() => next.handle()));
  }

  private async check(tenantId: string, method: string, path: string, query?: Record<string, unknown>) {
    const ent = await this.entitlements.forTenant(tenantId);
    if (ent.isPlatform) return;
    if (ent.tenantStatus !== 'ACTIVE') throw tenantLocked();
    const feature = featureForPath(path, query);
    if (feature && !ent.features[feature]) throw featureDisabled(feature);
    if (
      ent.readOnly &&
      !SAFE_METHODS.has(method.toUpperCase()) &&
      !READ_ONLY_WRITE_ALLOWED.some((p) => p.test(path))
    ) {
      throw subscriptionReadOnly();
    }
  }
}
