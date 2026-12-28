import { Module } from '@nestjs/common';
import { FinanceModule } from '../finance/finance.module';
import { HrmModule } from '../hrm/hrm.module';
import { InventoryModule } from '../inventory/inventory.module';
import { BusinessController } from './business.controller';
import { BusinessService } from './business.service';

@Module({
  imports: [FinanceModule, HrmModule, InventoryModule],
  controllers: [BusinessController],
  providers: [BusinessService],
  exports: [BusinessService],
})
export class BusinessModule {}
