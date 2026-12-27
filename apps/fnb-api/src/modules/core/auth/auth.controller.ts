import { Body, Controller, Get, Headers, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { AuthService } from './auth.service';
import { LoginDto, PinLoginDto, RegisterPosDeviceDto } from './dto';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { TenantGuard } from '../../../common/guards/tenant.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { Roles } from '../../../common/decorators/roles.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { AuthUser, DEVICE_WRITE_ROLES } from '../../../common/types';

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('login')
  login(@Body() dto: LoginDto, @Req() req: Request) {
    return this.auth.login(dto, req.ip);
  }

  @Post('pin-login')
  pinLogin(@Body() dto: PinLoginDto, @Req() req: Request) {
    return this.auth.pinLogin(dto, req.ip);
  }

  @Post('pos-device')
  @UseGuards(JwtAuthGuard, TenantGuard, RolesGuard)
  @Roles(...DEVICE_WRITE_ROLES)
  registerDevice(
    @CurrentUser() user: AuthUser,
    @Body() dto: RegisterPosDeviceDto,
    @Req() req: Request,
  ) {
    return this.auth.registerPosDevice(dto, req.ip, user);
  }

  @Get('pin-context')
  pinContext(
    @Query('tenantCode') tenantCode: string,
    @Headers('x-device-id') deviceId?: string,
    @Headers('x-device-token') deviceToken?: string,
  ) {
    return this.auth.pinContext(tenantCode, deviceId, deviceToken);
  }
}
