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

@Module({
  controllers: [
    CategoriesController,
    MenuItemsController,
    OptionGroupsController,
    OptionsController,
    BranchItemPricesController,
    PrintersController,
    PosMenuController,
  ],
  providers: [MenuService],
})
export class PosModule {}
