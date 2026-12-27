import { Body, Controller, Get, Post, Query, Req } from '@nestjs/common';
import { Request } from 'express';
import { AuthService } from './auth.service';
import { LoginDto, PinLoginDto, RegisterPosDeviceDto } from './dto';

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
  registerDevice(@Body() dto: RegisterPosDeviceDto, @Req() req: Request) {
    return this.auth.registerPosDevice(dto, req.ip);
  }

  @Get('pin-context')
  pinContext(
    @Query('tenantCode') tenantCode: string,
    @Query('deviceId') deviceId?: string,
    @Query('deviceToken') deviceToken?: string,
  ) {
    return this.auth.pinContext(tenantCode, deviceId, deviceToken);
  }
}
