import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from './prisma/prisma.module';
import { AuditModule } from './modules/core/audit/audit.module';
import { CoreModule } from './modules/core/core.module';
import { PosModule } from './modules/pos/pos.module';
import { InventoryModule } from './modules/inventory/inventory.module';
import { ReportsModule } from './modules/reports/reports.module';
import { HrmModule } from './modules/hrm/hrm.module';
import { FinanceModule } from './modules/finance/finance.module';
import { BusinessModule } from './modules/business/business.module';
import { AiAgentModule } from './modules/ai-agent/ai-agent.module';
import { HealthController } from './health.controller';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, envFilePath: ['.env'] }),
    PrismaModule,
    AuditModule,
    CoreModule,
    PosModule,
    InventoryModule,
    ReportsModule,
    HrmModule,
    FinanceModule,
    BusinessModule,
    AiAgentModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
