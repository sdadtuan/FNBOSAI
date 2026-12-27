import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { TenantGuard } from '../../common/guards/tenant.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import {
  AuthUser,
  INVENTORY_APPROVE_ROLES,
  INVENTORY_VIEW_ROLES,
  INVENTORY_WRITE_ROLES,
  POS_SELL_ROLES,
} from '../../common/types';
import { InventoryService } from './inventory.service';
import { CountDto, ReceiptDto, RecipeDto, WasteDto } from './dto';

@Controller('inventory')
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
export class InventoryController {
  constructor(private readonly inventory: InventoryService) {}

  @Get('ingredients')
  @Roles(...INVENTORY_VIEW_ROLES)
  ingredients(@CurrentUser() user: AuthUser) {
    return this.inventory.listIngredients(user.tenantId);
  }

  @Post('ingredients')
  @Roles(...INVENTORY_WRITE_ROLES)
  createIngredient(@CurrentUser() user: AuthUser, @Body() dto: { sku: string; name: string; baseUnit: 'ML' | 'G' | 'PIECE'; minQty?: number; groupName?: string }) {
    return this.inventory.createIngredient(user, dto);
  }

  @Post('ingredients/:id/units')
  @Roles(...INVENTORY_WRITE_ROLES)
  addUnit(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: { name: string; factorToBase: number },
  ) {
    return this.inventory.addUnit(user, id, dto.name, dto.factorToBase);
  }

  @Get('recipes')
  @Roles(...INVENTORY_VIEW_ROLES)
  recipes(@CurrentUser() user: AuthUser) {
    return this.inventory.listRecipes(user.tenantId);
  }

  @Post('recipes')
  @Roles(...INVENTORY_WRITE_ROLES)
  upsertRecipe(@CurrentUser() user: AuthUser, @Body() dto: RecipeDto) {
    return this.inventory.upsertRecipe(user, dto);
  }

  @Get('warehouses')
  @Roles(...INVENTORY_VIEW_ROLES)
  warehouses(@CurrentUser() user: AuthUser, @Query('branchId') branchId?: string) {
    return this.inventory.listWarehouses(user, branchId);
  }

  @Get('balances')
  @Roles(...INVENTORY_VIEW_ROLES)
  balances(@CurrentUser() user: AuthUser, @Query('branchId') branchId?: string) {
    return this.inventory.listBalances(user, branchId);
  }

  @Get('low-stock')
  @Roles(...INVENTORY_VIEW_ROLES)
  lowStock(@CurrentUser() user: AuthUser, @Query('branchId') branchId?: string) {
    return this.inventory.lowStock(user, branchId);
  }

  @Get('ledger')
  @Roles(...INVENTORY_VIEW_ROLES)
  ledger(
    @CurrentUser() user: AuthUser,
    @Query('warehouseId') warehouseId: string,
    @Query('ingredientId') ingredientId?: string,
  ) {
    return this.inventory.ledger(user, warehouseId, ingredientId);
  }

  @Post('receipts')
  @Roles(...INVENTORY_WRITE_ROLES)
  receive(@CurrentUser() user: AuthUser, @Body() dto: ReceiptDto) {
    return this.inventory.receive(user, dto);
  }

  @Post('waste')
  @Roles(...INVENTORY_WRITE_ROLES)
  waste(@CurrentUser() user: AuthUser, @Body() dto: WasteDto) {
    return this.inventory.waste(user, dto);
  }

  @Post('counts')
  @Roles(...INVENTORY_WRITE_ROLES)
  createCount(@CurrentUser() user: AuthUser, @Body() dto: CountDto) {
    return this.inventory.createCount(user, dto);
  }

  @Post('counts/:id/approve')
  @Roles(...INVENTORY_APPROVE_ROLES)
  approveCount(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.inventory.approveCount(user, id);
  }

  @Patch('docs/:id')
  @Roles(...INVENTORY_WRITE_ROLES)
  updateDoc() {
    return this.inventory.updatePostedDoc();
  }

  @Post('docs/:id/delete')
  @Roles(...INVENTORY_WRITE_ROLES)
  deleteDoc() {
    return this.inventory.updatePostedDoc();
  }

  @Get('expiring')
  @Roles(...INVENTORY_VIEW_ROLES)
  expiring(
    @CurrentUser() user: AuthUser,
    @Query('days') days?: string,
    @Query('branchId') branchId?: string,
  ) {
    return this.inventory.expiring(user, days ? Number(days) : 14, branchId);
  }

  @Patch('costing-method')
  @Roles(...INVENTORY_APPROVE_ROLES)
  costing(@CurrentUser() user: AuthUser, @Body() dto: { method: 'WEIGHTED_AVG' | 'FIFO' }) {
    return this.inventory.setCostingMethod(user, dto.method);
  }

  @Get('transfers')
  @Roles(...INVENTORY_VIEW_ROLES)
  transfers(@CurrentUser() user: AuthUser) {
    return this.inventory.listTransfers(user);
  }

  @Post('transfers')
  @Roles(...INVENTORY_WRITE_ROLES)
  createTransfer(
    @CurrentUser() user: AuthUser,
    @Body() dto: { fromBranchId: string; toBranchId: string; lines: Array<{ ingredientId: string; qtyBase: number }> },
  ) {
    return this.inventory.createTransfer(user, dto);
  }

  @Post('transfers/:id/receive')
  @Roles(...INVENTORY_WRITE_ROLES)
  receiveTransfer(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: { lines: Array<{ ingredientId: string; qtyBase: number }> },
  ) {
    return this.inventory.receiveTransfer(user, id, dto);
  }

  @Get('purchase-orders')
  @Roles(...INVENTORY_VIEW_ROLES)
  purchaseOrders(@CurrentUser() user: AuthUser) {
    return this.inventory.listPurchaseOrders(user);
  }

  @Post('purchase-orders')
  @Roles(...INVENTORY_WRITE_ROLES)
  createPo(
    @CurrentUser() user: AuthUser,
    @Body()
    dto: {
      branchId: string;
      supplierId: string;
      lines: Array<{ ingredientId: string; qty: number; unitName: string; unitCost: number }>;
    },
  ) {
    return this.inventory.createPurchaseOrder(user, dto);
  }

  @Post('purchase-orders/:id/receive')
  @Roles(...INVENTORY_WRITE_ROLES)
  receivePo(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: { unpaid?: boolean }) {
    return this.inventory.receivePurchaseOrder(user, id, dto.unpaid !== false);
  }

  @Post('simulate-fail-next')
  @Roles(...INVENTORY_WRITE_ROLES)
  simulateFail() {
    const env = process.env.NODE_ENV || 'development';
    if (env !== 'development' && env !== 'test') {
      return { ok: false };
    }
    this.inventory.failNextDeduction = true;
    return { ok: true };
  }
}

@Controller('pos')
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
export class PosStockController {
  constructor(private readonly inventory: InventoryService) {}

  @Get('branches/:branchId/stock-warnings')
  @Roles(...POS_SELL_ROLES)
  warnings(@CurrentUser() user: AuthUser, @Param('branchId') branchId: string) {
    return this.inventory.warningsForPos(user, branchId);
  }
}
