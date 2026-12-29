import { Controller, Get, Post, Body, Query, Res, Sse, UnauthorizedException, UseGuards } from '@nestjs/common';
import { Response } from 'express';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { TenantGuard } from '../../common/guards/tenant.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AuthUser, POS_SELL_ROLES } from '../../common/types';
import { KdsEventsService } from './kds-events.service';
import { KdsStreamTicketService } from './kds-stream-ticket.service';

@Controller('tables-kds/kds')
export class KdsStreamController {
  constructor(
    private readonly events: KdsEventsService,
    private readonly tickets: KdsStreamTicketService,
  ) {}

  @Post('stream-ticket')
  @UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
  @Roles(...POS_SELL_ROLES, 'BARISTA')
  issueKdsTicket(
    @CurrentUser() user: AuthUser,
    @Body() body: { branchId: string; stationId: string },
  ) {
    return this.tickets.issueKds(user, body.branchId, body.stationId);
  }

  @Post('pos-stream-ticket')
  @UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
  @Roles(...POS_SELL_ROLES, 'BARISTA')
  issuePosTicket(@CurrentUser() user: AuthUser, @Body() body: { branchId: string }) {
    return this.tickets.issuePos(user, body.branchId);
  }

  @Get('stream')
  @Sse()
  kdsStream(@Query('ticket') ticket: string | undefined, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('X-Accel-Buffering', 'no');
    if (!ticket?.trim()) throw new UnauthorizedException('Thiếu vé stream');
    const ctx = this.tickets.verify(ticket);
    if (ctx.kind !== 'KDS' || !ctx.stationId) {
      throw new UnauthorizedException('Vé không dùng cho KDS');
    }
    return this.events.streamKds(ctx.tenantId, ctx.branchId, ctx.stationId);
  }

  @Get('pos-stream')
  @Sse()
  posStream(@Query('ticket') ticket: string | undefined, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('X-Accel-Buffering', 'no');
    if (!ticket?.trim()) throw new UnauthorizedException('Thiếu vé stream');
    const ctx = this.tickets.verify(ticket);
    if (ctx.kind !== 'POS') throw new UnauthorizedException('Vé không dùng cho POS');
    return this.events.streamPos(ctx.tenantId, ctx.branchId);
  }
}