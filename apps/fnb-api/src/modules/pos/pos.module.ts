import { Module } from '@nestjs/common';
import { MenuService } from './menu/menu.service';
import {
  BranchItemPricesController,
  CategoriesController,
  MenuItemsController,
  OptionGroupsController,
  OptionsController,
  PosMenuController,
  PrintersController,
} from './menu/menu.controllers';
import { PricingService } from './pricing/pricing.service';
import { OrdersService } from './orders/orders.service';
import { OrdersController } from './orders/orders.controller';
import { ShiftsService } from './shifts/shifts.service';
import { ShiftsController } from './shifts/shifts.controller';
import { PrintService } from './print/print.service';
import { PrintBridgeController, PrintJobsController } from './print/print.controller';
import { DevicesController } from './devices/devices.controller';
import { InventoryModule } from '../inventory/inventory.module';
import { AuthModule } from '../core/auth/auth.module';
import { HrmModule } from '../hrm/hrm.module';
import { OutboxWorker } from './print/outbox.worker';

@Module({
  imports: [InventoryModule, AuthModule, HrmModule],
  controllers: [
    CategoriesController,
    MenuItemsController,
    OptionGroupsController,
    OptionsController,
    BranchItemPricesController,
    PrintersController,
    PosMenuController,
    OrdersController,
    ShiftsController,
    PrintJobsController,
    PrintBridgeController,
    DevicesController,
  ],
  providers: [
    MenuService,
    PricingService,
    OrdersService,
    ShiftsService,
    PrintService,
    OutboxWorker,
  ],
})
export class PosModule {}
