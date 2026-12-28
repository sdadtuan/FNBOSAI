import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { AuthUser } from '../../common/types';
import { EntitlementsService } from '../saas/entitlements.service';
import { assertCopilotRole } from './ai-access';

/** BR-23: every /api/ai-agent route requires an allowed copilot role (not CASHIER/BARISTA/platform SUPER_ADMIN). */
@Injectable()
export class AiCopilotGuard implements CanActivate {
  constructor(private readonly entitlements: EntitlementsService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const user = context.switchToHttp().getRequest().user as AuthUser;
    const ent = await this.entitlements.forTenant(user.tenantId);
    assertCopilotRole(user, ent.isPlatform);
    return true;
  }
}