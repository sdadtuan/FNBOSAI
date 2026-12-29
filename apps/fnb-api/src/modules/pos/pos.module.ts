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
  MenuIoController,
} from './menu/menu.controllers';
import { MenuIoService } from './menu/menu-io.service';
import { PromotionsService } from './promotions/promotions.service';
import {
  CombosController,
  PromotionsController,
  VouchersController,
} from './promotions/promotions.controller';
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
    MenuIoController,
    PromotionsController,
    VouchersController,
    CombosController,
  ],
  providers: [
    MenuService,
    PricingService,
    OrdersService,
    ShiftsService,
    PrintService,
    OutboxWorker,
    MenuIoService,
    PromotionsService,
  ],
  exports: [OrdersService, ShiftsService, PricingService, PrintService, PromotionsService],
})
export class PosModule {}
