import { Global, Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { EntitlementsService } from './entitlements.service';
import { SaasPolicyInterceptor } from './saas-policy.interceptor';
import { SupportSessionsService } from './support-sessions.service';
import { SaasController, TenantSupportSessionsController } from './saas.controller';

@Global()
@Module({
  controllers: [SaasController, TenantSupportSessionsController],
  providers: [
    EntitlementsService,
    SupportSessionsService,
    { provide: APP_INTERCEPTOR, useClass: SaasPolicyInterceptor },
  ],
  exports: [EntitlementsService, SupportSessionsService],
})
export class SaasModule {}
