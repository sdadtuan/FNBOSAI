import { Module } from '@nestjs/common';
import { TablesKdsController } from './tables-kds.controller';
import { TablesKdsService } from './tables-kds.service';
import { KdsEventsService } from './kds-events.service';
import { PosModule } from '../pos/pos.module';
import { InventoryModule } from '../inventory/inventory.module';
import { AuthModule } from '../core/auth/auth.module';
import { AuditModule } from '../core/audit/audit.module';

@Module({
  imports: [PosModule, InventoryModule, AuthModule, AuditModule],
  controllers: [TablesKdsController],
  providers: [TablesKdsService, KdsEventsService],
  exports: [TablesKdsService, KdsEventsService],
})
export class TablesKdsModule {}