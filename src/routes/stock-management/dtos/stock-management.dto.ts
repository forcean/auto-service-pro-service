import {
  IsMongoId,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Min,
  IsEnum,
  IsDateString,
  IsBoolean,
} from 'class-validator';
import { Type } from 'class-transformer';
import {
  EStockMovementType,
  EStockReferenceType,
  EStockStatus,
} from '../enums/stock.enum';
import { PaginationQuery } from 'src/common/dto/pagination.dto';

export class CreateStockDto {
  @IsMongoId()
  @IsNotEmpty()
  productId!: string;

  @IsString()
  @IsNotEmpty()
  sku!: string;

  @IsOptional()
  @IsMongoId()
  warehouseId?: string;

  @IsInt()
  @Min(0)
  quantity!: number;

  @IsOptional()
  @Min(0)
  averageCost?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  reserved?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  minStock?: number;
}

export class UpdateStockDto {
  @IsOptional()
  @IsInt()
  @Min(0)
  quantity?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  reserved?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  minStock?: number;
}

export class getStockListDto extends PaginationQuery {
  @IsOptional()
  @IsString()
  keyword?: string;

  @IsOptional()
  @IsMongoId()
  warehouseId?: string;

  @IsOptional()
  @IsBoolean()
  @Type(() => Boolean)
  alertOnly?: boolean;

  @IsOptional()
  @IsEnum(EStockStatus)
  status?: EStockStatus;
}

export class ReceiveStockDto {
  @IsInt()
  @Min(1)
  quantity!: number;

  @IsOptional()
  @IsEnum(EStockReferenceType)
  referenceType?: EStockReferenceType; //ประเภทของเหตุการณ์หรือเอกสารต้นทาง

  @IsOptional()
  @IsString()
  referenceId?: string; //ID ของเอกสารต้นทาง

  @IsOptional()
  @IsString()
  remark?: string;
}

export class IssueStockDto {
  @IsInt()
  @Min(1)
  quantity!: number;

  @IsOptional()
  @IsString()
  referenceType?: string;

  @IsOptional()
  @IsString()
  referenceId?: string;

  @IsOptional()
  @IsString()
  remark?: string;
}

export class ReserveStockDto {
  @IsInt()
  @Min(1)
  quantity!: number;

  @IsOptional()
  @IsString()
  referenceType?: string;

  @IsOptional()
  @IsString()
  referenceId?: string;

  @IsOptional()
  @IsString()
  remark?: string;
}

export class ReleaseReservationDto {
  @IsInt()
  @Min(1)
  quantity!: number;

  @IsOptional()
  @IsString()
  referenceType?: string;

  @IsOptional()
  @IsString()
  referenceId?: string;

  @IsOptional()
  @IsString()
  remark?: string;
}

export class ReturnStockDto {
  @IsInt()
  @Min(1)
  quantity!: number;

  @IsOptional()
  @IsString()
  referenceType?: string;

  @IsOptional()
  @IsString()
  referenceId?: string;

  @IsOptional()
  @IsString()
  remark?: string;
}

export class AdjustStockDto {
  @IsInt()
  @Min(0)
  actualQuantity!: number;

  @IsOptional()
  @IsString()
  referenceType?: string;

  @IsOptional()
  @IsString()
  referenceId?: string;

  @IsOptional()
  @IsString()
  remark?: string;
}

export class CreateStockMovementDto {
  productId!: string;
  sku!: string;
  movementType!: EStockMovementType;
  quantity!: number;
  beforeQty!: number;
  afterQty!: number;
  unitCost?: number;
  referenceType?: string;

  referenceId?: string;

  remark?: string;
}

export class getMovementListDto extends PaginationQuery {
  @IsOptional()
  @IsMongoId()
  productId?: string;

  @IsOptional()
  @IsString()
  sku?: string;

  @IsString()
  @IsOptional()
  @IsEnum(EStockMovementType)
  movementType?: string;

  @IsString()
  @IsOptional()
  @IsEnum(EStockReferenceType)
  referenceType?: string;

  @IsOptional()
  @IsString()
  referenceId?: string;

  @IsOptional()
  @IsString()
  createdBy?: string;

  @IsOptional()
  @IsString()
  keyword?: string;

  @IsOptional()
  @IsString()
  warehouseId?: string;

  @IsOptional()
  @IsDateString()
  startDate?: string;

  @IsOptional()
  @IsDateString()
  endDate?: string;

  @IsOptional()
  @IsString({ message: 'sort must be a string' })
  sort?: string;
}
