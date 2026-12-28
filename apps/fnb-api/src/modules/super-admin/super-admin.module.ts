import { Module } from '@nestjs/common';
import { BusinessModule } from '../business/business.module';
import { AiAgentModule } from '../ai-agent/ai-agent.module';
import { SuperAdminController } from './super-admin.controller';
import { SuperAdminService } from './super-admin.service';
import { PlatformAdminGuard } from './platform-admin.guard';

@Module({
  imports: [BusinessModule, AiAgentModule],
  controllers: [SuperAdminController],
  providers: [SuperAdminService, PlatformAdminGuard],
})
export class SuperAdminModule {}
