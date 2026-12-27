import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
} from 'class-validator';
import { RoleCode } from '@prisma/client';

export class CreateEmployeeDto {
  @IsString()
  @Length(1, 120)
  fullName!: string;

  @IsOptional()
  @IsEmail()
  email?: string;

  @IsOptional()
  @IsString()
  @Length(6, 72)
  password?: string;

  @IsOptional()
  @IsString()
  @Matches(/^\d{4,6}$/)
  pin?: string;

  @IsEnum(RoleCode)
  roleCode!: RoleCode;

  @IsArray()
  @ArrayMinSize(1)
  @IsUUID('4', { each: true })
  branchIds!: string[];
}

export class UpdateEmployeeDto {
  @IsOptional()
  @IsString()
  @Length(1, 120)
  fullName?: string;

  @IsOptional()
  @IsEmail()
  email?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  branchIds?: string[];
}

export class ChangeRoleDto {
  @IsEnum(RoleCode)
  roleCode!: RoleCode;
}

export class ResetPinDto {
  @IsString()
  @Matches(/^\d{4,6}$/)
  pin!: string;
}
