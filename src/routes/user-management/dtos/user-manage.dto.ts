import {
  IsBoolean,
  IsEnum,
  IsMongoId,
  IsNotEmpty,
  IsOptional,
  IsString,
  ValidateIf,
} from 'class-validator';
import { IsAccountPassword } from 'src/common/auth/password-policy';
import { PaginationQuery } from 'src/common/dto/pagination.dto';
import { EUserRole } from 'src/common/dto/roles.enum';

export class registerDto {
  @IsString()
  @IsNotEmpty()
  publicId!: string;

  @IsAccountPassword()
  painTextPassword!: string;

  @IsString()
  @IsNotEmpty()
  email!: string;

  @IsString()
  @IsNotEmpty()
  phoneNumber!: string;

  @IsString()
  @IsNotEmpty()
  firstname!: string;

  @IsString()
  @IsNotEmpty()
  lastname!: string;

  @IsString()
  @IsNotEmpty()
  @IsEnum(EUserRole)
  role!: EUserRole;

  @IsOptional()
  @IsMongoId()
  managerId?: string;
}

export class updateUserDto {
  @IsString()
  @IsOptional()
  email?: string;

  @IsString()
  @IsOptional()
  phoneNumber?: string;

  @IsString()
  @IsOptional()
  firstname?: string;

  @IsString()
  @IsOptional()
  lastname?: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsEnum(EUserRole)
  role?: EUserRole;

  /** null removes the manager. */
  @IsOptional()
  @IsMongoId()
  managerId?: string | null;
}
export class updateUserStatusDto {
  @IsBoolean()
  activeFlag!: boolean;
}

export class getUserWithPaginationDto extends PaginationQuery {
  @IsOptional()
  @IsMongoId()
  managerId?: string;

  @IsString()
  @IsOptional()
  @IsEnum(EUserRole)
  role?: EUserRole;

  @IsString()
  @IsOptional()
  publicId?: string;
}

/** Field name kept from the old body so the front end does not change. */
export class resetPasswordDto {
  @IsAccountPassword()
  painTextPassword!: string;
}

export class changeOwnPasswordDto {
  @IsString()
  @IsNotEmpty()
  currentPassword!: string;

  @IsAccountPassword()
  newPassword!: string;
}
