import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { TenantGuard } from '../../../common/guards/tenant.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { Roles } from '../../../common/decorators/roles.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import {
  AuthUser,
  MENU_WRITE_ROLES,
  POS_MENU_ROLES,
  PRINTER_WRITE_ROLES,
} from '../../../common/types';
import { MenuService } from './menu.service';
import { MenuIoService } from './menu-io.service';
import { MenuImportDto } from '../promotions/dto';
import { Res } from '@nestjs/common';
import { Response } from 'express';
import {
  CreateCategoryDto,
  CreateMenuItemDto,
  CreateOptionDto,
  CreateOptionGroupDto,
  CreatePrinterDto,
  UpdateCategoryDto,
  UpdateMenuItemDto,
  UpdateOptionDto,
  UpdateOptionGroupDto,
  UpdatePrinterDto,
  UpsertBranchItemPriceDto,
} from './dto';

@Controller('categories')
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
export class CategoriesController {
  constructor(private readonly menu: MenuService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.menu.listCategories(user.tenantId);
  }

  @Post()
  @Roles(...MENU_WRITE_ROLES)
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateCategoryDto) {
    return this.menu.createCategory(user, dto);
  }

  @Patch(':id')
  @Roles(...MENU_WRITE_ROLES)
  update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: UpdateCategoryDto) {
    return this.menu.updateCategory(user, id, dto);
  }

  @Delete(':id')
  @Roles(...MENU_WRITE_ROLES)
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.menu.removeCategory(user, id);
  }
}

@Controller('menu-items')
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
export class MenuItemsController {
  constructor(private readonly menu: MenuService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.menu.listItems(user.tenantId);
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.menu.getItem(user.tenantId, id);
  }

  @Post()
  @Roles(...MENU_WRITE_ROLES)
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateMenuItemDto) {
    return this.menu.createItem(user, dto);
  }

  @Patch(':id')
  @Roles(...MENU_WRITE_ROLES)
  update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: UpdateMenuItemDto) {
    return this.menu.updateItem(user, id, dto);
  }

  @Delete(':id')
  @Roles(...MENU_WRITE_ROLES)
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.menu.removeItem(user, id);
  }
}

@Controller('option-groups')
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
export class OptionGroupsController {
  constructor(private readonly menu: MenuService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.menu.listOptionGroups(user.tenantId);
  }

  @Post()
  @Roles(...MENU_WRITE_ROLES)
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateOptionGroupDto) {
    return this.menu.createOptionGroup(user, dto);
  }

  @Patch(':id')
  @Roles(...MENU_WRITE_ROLES)
  update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateOptionGroupDto,
  ) {
    return this.menu.updateOptionGroup(user, id, dto);
  }

  @Delete(':id')
  @Roles(...MENU_WRITE_ROLES)
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.menu.removeOptionGroup(user, id);
  }

  @Post(':id/options')
  @Roles(...MENU_WRITE_ROLES)
  createOption(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: CreateOptionDto,
  ) {
    return this.menu.createOption(user, id, dto);
  }
}

@Controller('options')
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
export class OptionsController {
  constructor(private readonly menu: MenuService) {}

  @Patch(':id')
  @Roles(...MENU_WRITE_ROLES)
  update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: UpdateOptionDto) {
    return this.menu.updateOption(user, id, dto);
  }

  @Delete(':id')
  @Roles(...MENU_WRITE_ROLES)
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.menu.removeOption(user, id);
  }
}

@Controller('branch-item-prices')
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
export class BranchItemPricesController {
  constructor(private readonly menu: MenuService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query('branchId') branchId?: string) {
    return this.menu.listBranchPrices(user, branchId);
  }

  @Put()
  @Roles(...MENU_WRITE_ROLES)
  upsert(@CurrentUser() user: AuthUser, @Body() dto: UpsertBranchItemPriceDto) {
    return this.menu.upsertBranchPrice(user, dto);
  }

  @Delete(':id')
  @Roles(...MENU_WRITE_ROLES)
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.menu.removeBranchPrice(user, id);
  }
}

@Controller('printers')
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
export class PrintersController {
  constructor(private readonly menu: MenuService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.menu.listPrinters(user);
  }

  @Post()
  @Roles(...PRINTER_WRITE_ROLES)
  create(@CurrentUser() user: AuthUser, @Body() dto: CreatePrinterDto) {
    return this.menu.createPrinter(user, dto);
  }

  @Patch(':id')
  @Roles(...PRINTER_WRITE_ROLES)
  update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: UpdatePrinterDto) {
    return this.menu.updatePrinter(user, id, dto);
  }

  @Delete(':id')
  @Roles(...PRINTER_WRITE_ROLES)
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.menu.removePrinter(user, id);
  }
}

@Controller('pos')
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
export class PosMenuController {
  constructor(private readonly menu: MenuService) {}

  @Get('branches/:branchId/menu')
  @Roles(...POS_MENU_ROLES)
  menuByBranch(@CurrentUser() user: AuthUser, @Param('branchId') branchId: string) {
    return this.menu.posMenu(user, branchId);
  }
}

@Controller('menu-io')
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
@Roles(...MENU_WRITE_ROLES)
export class MenuIoController {
  constructor(private readonly io: MenuIoService) {}

  @Get('export')
  async export(@CurrentUser() user: AuthUser, @Query('format') format: string, @Res() res: Response) {
    const file = await this.io.export(user, format || 'csv');
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.send(file.body);
  }

  @Post('import/preview')
  preview(@CurrentUser() user: AuthUser, @Body() dto: MenuImportDto) {
    return this.io.preview(user, dto.csv);
  }

  @Post('import/commit')
  commit(@CurrentUser() user: AuthUser, @Body() dto: MenuImportDto) {
    return this.io.commit(user, dto.csv);
  }
}
