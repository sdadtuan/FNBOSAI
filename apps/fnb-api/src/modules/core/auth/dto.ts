import { IsEmail, IsOptional, IsString, IsUUID, Length, Matches } from 'class-validator';

export class LoginDto {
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

  @IsOptional()
  @IsUUID()
  employeeId?: string;
}
