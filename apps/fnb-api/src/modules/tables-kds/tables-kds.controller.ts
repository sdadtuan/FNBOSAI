import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { TenantGuard } from '../../common/guards/tenant.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AuthUser, POS_SELL_ROLES } from '../../common/types';
import { TablesKdsService } from './tables-kds.service';
@Controller('tables-kds')
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
export class TablesKdsController {
  constructor(private readonly tables: TablesKdsService) {}

  @Get('branches/:branchId/floor')
  @Roles(...POS_SELL_ROLES, 'BARISTA')
  floor(@CurrentUser() user: AuthUser, @Param('branchId') branchId: string) {
    return this.tables.floorPlan(user, branchId);
  }

  @Get('areas')
  @Roles(...POS_SELL_ROLES, 'BARISTA')
  areas(@CurrentUser() user: AuthUser, @Query('branchId') branchId: string) {
    return this.tables.listAreas(user, branchId);
  }

  @Post('areas')
  @Roles('OWNER', 'CHAIN_MANAGER', 'BRANCH_MANAGER')
  createArea(@CurrentUser() user: AuthUser, @Body() body: { branchId: string; code: string; name: string }) {
    return this.tables.createArea(user, body);
  }

  @Get('stations')
  @Roles(...POS_SELL_ROLES, 'BARISTA')
  stations(@CurrentUser() user: AuthUser, @Query('branchId') branchId: string) {
    return this.tables.listStations(user, branchId);
  }

  @Post('stations')
  @Roles('OWNER', 'CHAIN_MANAGER', 'BRANCH_MANAGER')
  createStation(
    @CurrentUser() user: AuthUser,
    @Body() body: { branchId: string; code: string; name: string; sortOrder?: number },
  ) {
    return this.tables.createStation(user, body);
  }

  @Patch('stations/:stationId')
  @Roles('OWNER', 'CHAIN_MANAGER', 'BRANCH_MANAGER')
  updateStation(
    @CurrentUser() user: AuthUser,
    @Param('stationId') stationId: string,
    @Body() body: { name?: string; sortOrder?: number; isActive?: boolean },
  ) {
    return this.tables.updateStation(user, stationId, body);
  }

  @Post('tables')
  @Roles('OWNER', 'CHAIN_MANAGER', 'BRANCH_MANAGER')
  createTable(
    @CurrentUser() user: AuthUser,
    @Body()
    body: {
      branchId: string;
      areaId?: string;
      code: string;
      name: string;
      seats?: number;
      posX?: number;
      posY?: number;
    },
  ) {
    return this.tables.createTable(user, body);
  }

  @Post('tables/:tableId/regenerate-qr')
  @Roles('OWNER', 'CHAIN_MANAGER', 'BRANCH_MANAGER')
  regenQr(@CurrentUser() user: AuthUser, @Param('tableId') tableId: string) {
    return this.tables.regenerateQr(user, tableId);
  }

  @Post('tables/:tableId/open')
  @Roles(...POS_SELL_ROLES)
  openTable(
    @CurrentUser() user: AuthUser,
    @Param('tableId') tableId: string,
    @Body() body: { clientOrderId: string; idempotencyKey: string; guestCount?: number },
  ) {
    return this.tables.openTable(user, tableId, body);
  }

  @Post('tables/:tableId/clear')
  @Roles(...POS_SELL_ROLES)
  clearTable(@CurrentUser() user: AuthUser, @Param('tableId') tableId: string) {
    return this.tables.clearTable(user, tableId);
  }

  @Post('orders/:orderId/send-kitchen')
  @Roles(...POS_SELL_ROLES)
  sendKitchen(
    @CurrentUser() user: AuthUser,
    @Param('orderId') orderId: string,
    @Body() body: { idempotencyKey: string; lineIds?: string[] },
  ) {
    return this.tables.sendKitchen(user, orderId, body);
  }

  @Patch('orders/:orderId/lines/:lineId/hold')
  @Roles(...POS_SELL_ROLES)
  holdLine(
    @CurrentUser() user: AuthUser,
    @Param('orderId') orderId: string,
    @Param('lineId') lineId: string,
    @Body() body: { hold: boolean },
  ) {
    return this.tables.holdLine(user, orderId, lineId, body.hold);
  }

  @Post('orders/:orderId/lines/:lineId/void-sent')
  @Roles(...POS_SELL_ROLES)
  voidSent(
    @CurrentUser() user: AuthUser,
    @Param('orderId') orderId: string,
    @Param('lineId') lineId: string,
    @Body() body: { reason: string; managerPin: string },
  ) {
    return this.tables.voidSentLine(user, orderId, lineId, body);
  }

  @Post('orders/:orderId/interim-bill')
  @Roles(...POS_SELL_ROLES)
  interim(@CurrentUser() user: AuthUser, @Param('orderId') orderId: string) {
    return this.tables.interimBill(user, orderId);
  }

  @Post('orders/:orderId/lines/:lineId/remake')
  @Roles(...POS_SELL_ROLES)
  remake(
    @CurrentUser() user: AuthUser,
    @Param('orderId') orderId: string,
    @Param('lineId') lineId: string,
    @Body() body: { reason: string },
  ) {
    return this.tables.remakeLine(user, orderId, lineId, body);
  }

  @Post('orders/:orderId/transfer')
  @Roles(...POS_SELL_ROLES)
  transfer(
    @CurrentUser() user: AuthUser,
    @Param('orderId') orderId: string,
    @Body() body: { targetTableId: string },
  ) {
    return this.tables.transferTable(user, orderId, body.targetTableId);
  }

  @Post('orders/:orderId/merge')
  @Roles(...POS_SELL_ROLES)
  merge(
    @CurrentUser() user: AuthUser,
    @Param('orderId') targetOrderId: string,
    @Body() body: { sourceOrderId: string },
  ) {
    return this.tables.mergeOrders(user, targetOrderId, body.sourceOrderId);
  }

  @Post('orders/:orderId/split')
  @Roles(...POS_SELL_ROLES)
  split(
    @CurrentUser() user: AuthUser,
    @Param('orderId') orderId: string,
    @Body() body: { lineIds: string[]; clientOrderId: string; idempotencyKey: string },
  ) {
    return this.tables.splitOrder(user, orderId, body);
  }

  @Post('orders/:orderId/split-bill')
  @Roles(...POS_SELL_ROLES)
  splitBill(
    @CurrentUser() user: AuthUser,
    @Param('orderId') orderId: string,
    @Body()
    body: {
      mode: 'BY_ITEM' | 'BY_HEAD' | 'BY_AMOUNT';
      parts: number;
      lineIdsPerPart?: string[][];
      amounts?: number[];
    },
  ) {
    return this.tables.splitBill(user, orderId, body.mode, body.parts, body.lineIdsPerPart, body.amounts);
  }

  @Post('orders/:orderId/tips')
  @Roles(...POS_SELL_ROLES)
  tip(
    @CurrentUser() user: AuthUser,
    @Param('orderId') orderId: string,
    @Body() body: { amount: number; pool?: 'PERSONAL' | 'SHARED'; employeeId?: string; note?: string },
  ) {
    return this.tables.recordTip(user, orderId, body);
  }

  @Get('kds/stations/:stationId/tickets')
  @Roles(...POS_SELL_ROLES, 'BARISTA')
  kdsTickets(@CurrentUser() user: AuthUser, @Param('stationId') stationId: string) {
    return this.tables.kdsTickets(user, stationId);
  }

  @Post('kds/lines/:ticketLineId/accept')
  @Roles('BARISTA', ...POS_SELL_ROLES)
  accept(@CurrentUser() user: AuthUser, @Param('ticketLineId') ticketLineId: string) {
    return this.tables.kdsAcceptLine(user, ticketLineId);
  }

  @Post('kds/lines/:ticketLineId/done')
  @Roles('BARISTA', ...POS_SELL_ROLES)
  done(@CurrentUser() user: AuthUser, @Param('ticketLineId') ticketLineId: string) {
    return this.tables.kdsDoneLine(user, ticketLineId);
  }

  @Post('kds/lines/:ticketLineId/served')
  @Roles(...POS_SELL_ROLES, 'BARISTA')
  served(@CurrentUser() user: AuthUser, @Param('ticketLineId') ticketLineId: string) {
    return this.tables.kdsServeLine(user, ticketLineId);
  }

  @Post('kds/order-lines/:orderLineId/served')
  @Roles(...POS_SELL_ROLES)
  servedByOrderLine(@CurrentUser() user: AuthUser, @Param('orderLineId') orderLineId: string) {
    return this.tables.markOrderLineServed(user, orderLineId);
  }

  @Post('kds/menu-items/:menuItemId/sold-out')
  @Roles('BARISTA', ...POS_SELL_ROLES)
  soldOut(
    @CurrentUser() user: AuthUser,
    @Param('menuItemId') menuItemId: string,
    @Body() body: { branchId: string; reason?: string },
  ) {
    return this.tables.markSoldOut(user, menuItemId, body.branchId, body.reason);
  }

  @Post('kds/menu-items/:menuItemId/sold-out/clear')
  @Roles('BARISTA', ...POS_SELL_ROLES)
  clearSoldOut(
    @CurrentUser() user: AuthUser,
    @Param('menuItemId') menuItemId: string,
    @Body() body: { branchId: string },
  ) {
    return this.tables.clearSoldOut(user, menuItemId, body.branchId);
  }

  @Patch('tables/:tableId')
  @Roles('OWNER', 'CHAIN_MANAGER', 'BRANCH_MANAGER')
  updateTable(
    @CurrentUser() user: AuthUser,
    @Param('tableId') tableId: string,
    @Body()
    body: {
      areaId?: string | null;
      name?: string;
      seats?: number;
      shape?: string;
      posX?: number;
      posY?: number;
    },
  ) {
    return this.tables.updateTable(user, tableId, body);
  }
}