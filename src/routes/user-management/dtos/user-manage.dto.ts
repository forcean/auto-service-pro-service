import {
  IsBoolean,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  ValidateIf,
} from 'class-validator';
import { PaginationQuery } from 'src/common/dto/pagination.dto';
import { EUserRole } from 'src/common/dto/roles.enum';

export class registerDto {
  @IsString()
  @IsNotEmpty()
  publicId!: string;

  @IsString()
  @IsNotEmpty()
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

  @IsString()
  @IsOptional()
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

  @IsString()
  @IsOptional()
  managerId?: string | null;
}
export class updateUserStatusDto {
  @IsBoolean()
  activeFlag!: boolean;
}

export class getUserWithPaginationDto extends PaginationQuery {
  @IsString()
  @IsOptional()
  managerId?: string;

  @IsString()
  @IsOptional()
  @IsEnum(EUserRole)
  role?: EUserRole;

  @IsString()
  @IsOptional()
  publicId?: string;
}
