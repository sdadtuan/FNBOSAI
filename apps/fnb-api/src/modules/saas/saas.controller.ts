import { Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { TenantGuard } from '../../common/guards/tenant.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AuthUser } from '../../common/types';
import { EntitlementsService } from './entitlements.service';
import { SupportSessionsService } from './support-sessions.service';
import { FEATURE_LABELS } from './features';

@Controller('saas')
@UseGuards(JwtAuthGuard, TenantGuard)
export class SaasController {
  constructor(private readonly entitlements: EntitlementsService) {}

  @Get('me')
  async me(@CurrentUser() user: AuthUser) {
    const ent = await this.entitlements.forTenant(user.tenantId);
    return { ...ent, featureLabels: FEATURE_LABELS };
  }
}

/** BR-22: the tenant owner grants, rejects or revokes platform support access. */
@Controller('support-sessions')
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
@Roles('OWNER')
export class TenantSupportSessionsController {
  constructor(private readonly sessions: SupportSessionsService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.sessions.listForTenant(user.tenantId);
  }

  @Post(':id/approve')
  approve(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.sessions.approve(user, id);
  }

  @Post(':id/reject')
  reject(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.sessions.reject(user, id);
  }

  @Post(':id/revoke')
  revoke(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.sessions.revoke(user, id);
  }
}
