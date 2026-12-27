import { Body, Controller, Get, Headers, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { AuthService } from '../../core/auth/auth.service';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { TenantGuard } from '../../../common/guards/tenant.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { Roles } from '../../../common/decorators/roles.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { AuthUser, POS_SELL_ROLES } from '../../../common/types';
import { PrintService } from './print.service';

@Controller('pos/print-jobs')
@UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
@Roles(...POS_SELL_ROLES)
export class PrintJobsController {
  constructor(private readonly print: PrintService) {}

  @Get()
  list(
    @CurrentUser() user: AuthUser,
    @Query('orderId') orderId?: string,
    @Query('branchId') branchId?: string,
  ) {
    if (orderId) return this.print.listByOrder(user.tenantId, orderId, user);
    return this.print.list(user, branchId);
  }

  @Post(':id/reprint')
  reprint(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.print.reprint(user, id);
  }

  @Post('orders/:orderId/simulate-fail')
  simulateFail(@CurrentUser() user: AuthUser, @Param('orderId') orderId: string) {
    return this.print.simulateFail(user, orderId);
  }
}

@Controller('print-bridge')
export class PrintBridgeController {
  constructor(
    private readonly print: PrintService,
    private readonly auth: AuthService,
  ) {}

  @Post('offline-ticket')
  offlineTicket(
    @Headers('x-device-id') deviceId?: string,
    @Headers('x-device-token') deviceToken?: string,
    @Body() body?: { branchId?: string },
  ) {
    return this.auth.issueOfflinePrintTicket(deviceId, deviceToken, body?.branchId);
  }

  @Post('authorize')
  authorize(
    @Req() req: Request,
    @Headers('authorization') authorization?: string,
    @Headers('x-device-id') deviceId?: string,
    @Headers('x-device-token') deviceToken?: string,
    @Body() body?: { branchId?: string; payloadBytes?: number },
  ) {
    const raw = JSON.stringify(body ?? {});
    return this.auth.assertPrintAuthorized({
      authorization,
      deviceId,
      deviceToken,
      branchId: body?.branchId,
      payloadBytes: body?.payloadBytes ?? raw.length,
      ip: req.ip,
    });
  }

  @Get('jobs')
  pending(
    @Headers('x-print-token') token: string | undefined,
    @Query('branchId') branchId?: string,
  ) {
    return this.print.pendingForBridge(token, branchId);
  }

  @Post('jobs/:id/ack')
  ack(
    @Headers('x-print-token') token: string | undefined,
    @Param('id') id: string,
    @Body() body: { ok: boolean; error?: string; fallbackPrinterId?: string },
  ) {
    return this.print.ackBridge(token, id, body.ok, body.error, body.fallbackPrinterId);
  }
}
