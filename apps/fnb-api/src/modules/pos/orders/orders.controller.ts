import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { TenantGuard } from '../../../common/guards/tenant.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { Roles } from '../../../common/decorators/roles.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { AuthUser, POS_SELL_ROLES } from '../../../common/types';
import { OrdersService } from './orders.service';
import { AddComboDto, ApplyVoucherDto } from '../promotions/dto';
import {
  CreateOrderDto,
  DiscountDto,
  OrderLineInputDto,
  PayOrderDto,
  SyncOrderDto,
  UpdateOrderDto,
  VoidOrderDto,
  CancelOrderDto,
} from './dto';

@Controller('pos/orders')
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
@Roles(...POS_SELL_ROLES)
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Get()
  list(
    @CurrentUser() user: AuthUser,
    @Query('branchId') branchId: string,
    @Query('q') q?: string,
    @Query('status') status?: string,
  ) {
    return this.orders.list(user, branchId, q, status);
  }

  @Get('mismatches')
  mismatches(@CurrentUser() user: AuthUser, @Query('branchId') branchId: string) {
    return this.orders.mismatches(user, branchId);
  }

  @Get('period-review')
  @Roles('OWNER', 'ACCOUNTANT_HR')
  periodReview(@CurrentUser() user: AuthUser, @Query('branchId') branchId?: string) {
    return this.orders.listPeriodReview(user, branchId);
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateOrderDto) {
    return this.orders.create(user, dto);
  }

  @Post('sync')
  sync(@CurrentUser() user: AuthUser, @Body() dto: SyncOrderDto) {
    return this.orders.sync(user, dto);
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.orders.get(user, id);
  }

  @Get(':id/vietqr')
  async vietqr(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const order = await this.orders.get(user, id);
    return this.orders.vietqr(order);
  }

  @Patch(':id')
  update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: UpdateOrderDto) {
    return this.orders.update(user, id, dto);
  }

  @Post(':id/period-review')
  @Roles('OWNER', 'ACCOUNTANT_HR')
  processPeriodReview(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: { reason?: string },
  ) {
    return this.orders.processPeriodReview(user, id, body.reason);
  }

  @Post(':id/lines/replace')
  replaceLines(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: { lines: OrderLineInputDto[] },
  ) {
    return this.orders.replaceLines(user, id, body.lines ?? []);
  }

  @Post(':id/lines')
  addLine(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: OrderLineInputDto,
  ) {
    return this.orders.addLine(user, id, dto);
  }

  @Patch(':id/lines/:lineId')
  updateLine(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('lineId') lineId: string,
    @Body() dto: OrderLineInputDto,
  ) {
    return this.orders.updateLine(user, id, lineId, dto);
  }

  @Delete(':id/lines/:lineId')
  removeLine(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('lineId') lineId: string,
  ) {
    return this.orders.removeLine(user, id, lineId);
  }

  @Post(':id/hold')
  hold(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.orders.hold(user, id);
  }

  @Post(':id/recall')
  recall(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.orders.recall(user, id);
  }

  @Post(':id/discount')
  discount(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: DiscountDto) {
    return this.orders.discount(user, id, dto);
  }

  @Post(':id/reprice')
  reprice(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.orders.reprice(user, id);
  }

  @Post(':id/voucher')
  applyVoucher(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: ApplyVoucherDto) {
    return this.orders.applyVoucher(user, id, dto.code);
  }

  @Delete(':id/voucher')
  removeVoucher(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.orders.removeVoucher(user, id);
  }

  @Post(':id/combos')
  addCombo(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: AddComboDto) {
    return this.orders.addCombo(user, id, dto);
  }

  @Post(':id/pay')
  pay(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: PayOrderDto) {
    return this.orders.pay(user, id, dto);
  }

  @Post(':id/void')
  voidOrder(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: VoidOrderDto) {
    return this.orders.voidOrRefund(user, id, dto);
  }

  @Post(':id/cancel')
  cancel(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: CancelOrderDto) {
    return this.orders.cancel(user, id, dto.reasonText);
  }

  @Post(':id/lines/:lineId/prep')
  setPrep(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('lineId') lineId: string,
    @Body() body: { prepStatus: 'QUEUED' | 'IN_PROGRESS' | 'DONE' },
  ) {
    return this.orders.setPrep(user, id, lineId, body.prepStatus);
  }
}
