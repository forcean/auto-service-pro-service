import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsMongoId,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { EPaymentMethod } from 'src/routes/billing/enums/billing.enum';
import { PaginationQuery } from 'src/common/dto/pagination.dto';

export class CreateSupplierDto {
  @IsString() @IsNotEmpty() @MaxLength(200) name!: string;
  @IsOptional() @IsString() @MaxLength(20) taxId?: string;
  @IsOptional() @IsString() @MaxLength(100) contactName?: string;
  @IsOptional() @IsString() @MaxLength(30) phone?: string;
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @IsString() @MaxLength(500) address?: string;
}

export class PurchaseOrderItemDto {
  @IsMongoId() productId!: string;
  @IsInt() @Min(1) quantity!: number;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) unitCost!: number;
}

export class CreatePurchaseOrderDto {
  @IsMongoId() supplierId!: string;
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => PurchaseOrderItemDto)
  items!: PurchaseOrderItemDto[];
  @IsOptional() @IsDateString() expectedDate?: string;
  @IsOptional() @IsString() @MaxLength(1000) note?: string;
}

export class RejectPurchaseOrderDto {
  @IsString() @IsNotEmpty() @MaxLength(500) reason!: string;
}

export class PurchaseOrderReceiptAllocationDto {
  @IsString() @IsNotEmpty() @MaxLength(50) issueNo!: string;
  @IsInt() @Min(1) quantity!: number;
}

export class ReceivePurchaseOrderDto {
  @IsOptional() @IsUUID() idempotencyKey?: string;
  @IsMongoId() productId!: string;
  @IsInt() @Min(1) quantity!: number;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => PurchaseOrderReceiptAllocationDto)
  allocations?: PurchaseOrderReceiptAllocationDto[];
}

export class AllocatablePurchaseOrderIssuesQueryDto {
  @IsMongoId() productId!: string;
}

export class PayPurchaseOrderDto {
  @IsOptional() @IsUUID() idempotencyKey?: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) amount!: number;
  @IsEnum(EPaymentMethod) method!: EPaymentMethod;
  @IsOptional() @IsString() @MaxLength(200) reference?: string;
}

export class PurchaseOrderListQueryDto extends PaginationQuery {
  @IsOptional() @IsString() @MaxLength(100) search?: string;

  @IsOptional()
  @IsIn([
    'PENDING_APPROVAL',
    'APPROVED',
    'REJECTED',
    'PARTIALLY_RECEIVED',
    'RECEIVED',
  ])
  status?: string;

  @IsOptional() @IsMongoId() supplierId?: string;
}
