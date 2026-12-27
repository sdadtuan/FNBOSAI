import { IsEmail, IsOptional, IsString, IsUUID, Length, Matches } from 'class-validator';

export class LoginDto {
  @IsString()
  @Length(2, 40)
  tenantCode!: string;

  @IsEmail()
  email!: string;

  @IsString()
  @Length(6, 72)
  password!: string;
}

export class PinLoginDto {
  @IsString()
  @Length(2, 40)
  tenantCode!: string;

  @IsUUID()
  branchId!: string;

  @IsString()
  @Matches(/^\d{4,6}$/)
  pin!: string;

  @IsUUID()
  employeeId!: string;

  @IsUUID()
  deviceId!: string;

  @IsString()
  @Length(16, 128)
  deviceToken!: string;
}

export class RegisterPosDeviceDto {
  @IsString()
  @Length(2, 40)
  tenantCode!: string;

  @IsUUID()
  branchId!: string;

  @IsString()
  @Length(1, 80)
  name!: string;
}
