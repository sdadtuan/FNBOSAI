import { Module } from '@nestjs/common';
import { TablesKdsController } from './tables-kds.controller';
import { KdsStreamController } from './kds-stream.controller';
import { TablesKdsService } from './tables-kds.service';
import { KdsEventsService } from './kds-events.service';
import { KdsStreamTicketService } from './kds-stream-ticket.service';
import { PosModule } from '../pos/pos.module';
import { InventoryModule } from '../inventory/inventory.module';
import { AuthModule } from '../core/auth/auth.module';
import { AuditModule } from '../core/audit/audit.module';

@Module({
  imports: [PosModule, InventoryModule, AuthModule, AuditModule],
  controllers: [TablesKdsController, KdsStreamController],
  providers: [TablesKdsService, KdsEventsService, KdsStreamTicketService],
  exports: [TablesKdsService, KdsEventsService, KdsStreamTicketService],
})
export class TablesKdsModule {}