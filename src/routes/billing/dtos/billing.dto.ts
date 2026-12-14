import {
  IsDateString,
  IsEnum,
  IsIn,
  IsMongoId,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
} from 'class-validator';
import { PaginationQuery } from 'src/common/dto/pagination.dto';
import {
  EInvoiceStatus,
  EPaymentMethod,
  EWorkOrderPaymentType,
} from '../enums/billing.enum';
import { EBillingApprovalStatus } from '../enums/billing-approval.enum';

export class CreateInvoiceDto {
  @IsMongoId()
  workOrderId!: string;
}

export class CreatePaymentDto {
  // Required (F-033): one UUID per submit, reused on retry.
  @IsUUID()
  idempotencyKey!: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount!: number;

  @IsEnum(EPaymentMethod)
  method!: EPaymentMethod;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  reference?: string;

  @IsOptional()
  @IsString()
  note?: string;
}

export class CreateWorkOrderPaymentDto extends CreatePaymentDto {
  @IsEnum(EWorkOrderPaymentType)
  type!: EWorkOrderPaymentType;
}

export class CreateRefundDto {
  // Required (F-033): one UUID per submit, reused on retry.
  @IsUUID()
  idempotencyKey!: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount!: number;

  @IsString()
  @IsNotEmpty()
  reason!: string;

  @IsOptional()
  @IsEnum(EPaymentMethod)
  method?: EPaymentMethod;
}

export class CreateCustomerCreditTransferDto {
  // Required (F-033): one UUID per submit, reused on retry.
  @IsUUID()
  idempotencyKey!: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount!: number;
}

export class VoidInvoiceDto {
  @IsString()
  @IsNotEmpty()
  reason!: string;
}

export class InvoiceListQueryDto extends PaginationQuery {
  @IsOptional()
  @IsEnum(EInvoiceStatus)
  status?: EInvoiceStatus;

  @IsOptional()
  @IsString()
  keyword?: string;

  @IsOptional()
  @IsDateString()
  issuedFrom?: string;

  @IsOptional()
  @IsDateString()
  issuedTo?: string;
}

export class PaymentListQueryDto extends PaginationQuery {
  @IsOptional()
  @IsString()
  keyword?: string;

  @IsOptional()
  @IsEnum(EPaymentMethod)
  method?: EPaymentMethod;

  @IsOptional()
  @IsDateString()
  paidFrom?: string;

  @IsOptional()
  @IsDateString()
  paidTo?: string;

  @IsOptional()
  @IsIn(['day', 'week', 'month'])
  chartInterval?: 'day' | 'week' | 'month';
}

export class BillingApprovalListQueryDto extends PaginationQuery {
  @IsOptional()
  @IsEnum(EBillingApprovalStatus)
  status?: EBillingApprovalStatus;
}

export class ApproveBillingRequestDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class RejectBillingRequestDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}
