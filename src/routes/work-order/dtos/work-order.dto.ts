import {
  IsArray,
  IsBoolean,
  IsBooleanString,
  IsDateString,
  IsEnum,
  IsMongoId,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { EFuelLevel, EWorkOrderStatus } from '../enums/work-order.enum';
import { PartialType } from '@nestjs/mapped-types';
import { PaginationQuery } from 'src/common/dto/pagination.dto';

export class ComplaintDto {
  @IsString()
  title!: string;

  @IsOptional()
  @IsString()
  description?: string;
}

export class InspectionItemDto {
  @IsString()
  item!: string;

  @IsEnum(['NOT_CHECKED', 'GOOD', 'WARNING', 'BAD'])
  status!: 'NOT_CHECKED' | 'GOOD' | 'WARNING' | 'BAD';

  @IsOptional()
  @IsString()
  remark?: string;
}

export class CreateWorkOrderDto {
  @IsMongoId()
  vehicleId!: string;

  @IsNumber()
  mileage!: number;

  @IsOptional()
  @IsEnum(EFuelLevel)
  fuelLevel?: EFuelLevel;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ComplaintDto)
  complaints!: ComplaintDto[];

  @IsOptional()
  @IsBoolean()
  inspectionRequired?: boolean;

  @ValidateIf((o) => o.inspectionRequired === true, {
    message: 'inspections is required when inspectionRequired is true',
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => InspectionItemDto)
  inspections?: InspectionItemDto[];

  @IsOptional()
  @IsString()
  diagnosis?: string;

  @IsOptional()
  @IsString()
  customerRemark?: string;

  @IsOptional()
  @IsString()
  internalRemark?: string;

  @IsOptional()
  @IsArray()
  images?: string[];

  @IsOptional()
  @IsDateString()
  expectedFinishDate?: string;

  @IsOptional()
  @IsMongoId()
  advisor?: string;
}

export class UpdateWorkOrderDto extends PartialType(CreateWorkOrderDto) {}

export class UpdateWorkOrderStatusDto {
  @IsEnum(EWorkOrderStatus)
  status!: EWorkOrderStatus;
}

export class RecordCustomerContactDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class GetWorkOrdersWithPaginationDto extends PaginationQuery {
  @IsOptional()
  @IsBooleanString()
  myOnly?: string;
  @IsString({ message: 'sort must be a string' })
  @IsOptional()
  sort?: string;

  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @IsEnum(EWorkOrderStatus)
  status?: EWorkOrderStatus;

  @IsOptional()
  @IsDateString()
  date?: string;
}
