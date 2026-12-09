import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsMongoId,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
  IsIn,
} from 'class-validator';
import type { AccountType } from 'src/repository/accounting/accounting.schema';
import { EPaymentMethod } from 'src/routes/billing/enums/billing.enum';

export class CreateAccountDto {
  @IsString()
  @Matches(/^\d{4,8}$/)
  code!: string;

  @IsString() 
  @IsNotEmpty() 
  @MaxLength(150) 
  name!: string;

  @IsEnum(['ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE'])
  type!: AccountType;
}

export class JournalLineDto {
  @IsString() 
  accountCode!: string;
  
  @IsNumber({ maxDecimalPlaces: 2 }) 
  @Min(0) 
  debit!: number;
  
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) credit!: number;
  @IsOptional() @IsString() @MaxLength(300) memo?: string;
}

export class CreateJournalDto {
  @IsOptional() @IsUUID() idempotencyKey?: string;
  @IsDateString() date!: string;
  @IsString() @IsNotEmpty() @MaxLength(500) description!: string;
  @IsArray()
  @ArrayMinSize(2)
  @ValidateNested({ each: true })
  @Type(() => JournalLineDto)
  lines!: JournalLineDto[];
}

export class ActivateAccountingDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => JournalLineDto)
  openingLines!: JournalLineDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => OpeningStockLineDto)
  openingStockLines?: OpeningStockLineDto[];
}

export class OpeningStockLineDto {
  @IsString() @IsMongoId() productId!: string;
  @IsInt() @Min(0) quantity!: number;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) averageCost!: number;
}

export class AccountingPeriodQueryDto {
  @IsString() @Matches(/^\d{4}-(0[1-9]|1[0-2])$/) period!: string;
}

export class TaxInvoiceProfileDto {
  @IsString() @IsNotEmpty() @MaxLength(200) sellerName!: string;
  @IsString() @Matches(/^\d{13}$/) taxId!: string;
  @IsString() @Matches(/^\d{5}$/) branchNo!: string;
  @IsString() @IsNotEmpty() @MaxLength(500) address!: string;
  @IsOptional() @IsString() @MaxLength(50) phone?: string;
}

export class CreateExpenseVoucherDto {
  @IsUUID() idempotencyKey!: string;
  @IsDateString() expenseDate!: string;
  @IsString() @IsNotEmpty() @MaxLength(500) description!: string;
  @IsString() @IsNotEmpty() @MaxLength(150) payeeName!: string;
  @IsString() @Matches(/^\d{4,8}$/) expenseAccountCode!: string;
  @IsOptional() @IsString() @MaxLength(100) supplierInvoiceNo?: string;
  @IsOptional() @IsString() @MaxLength(200) supportingDocumentRef?: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) amountBeforeVat!: number;
  @IsOptional() @IsBoolean() includeVat?: boolean;
  @ValidateIf((expense) => expense.includeVat === false)
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  taxExemptReason?: string;
}

export class ExpenseApprovalDto {
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class RejectExpenseDto {
  @IsString() @IsNotEmpty() @MaxLength(500) reason!: string;
}

export class PayExpenseDto {
  @IsUUID() idempotencyKey!: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) amount!: number;
  @IsEnum(EPaymentMethod) method!: EPaymentMethod;
  @IsOptional() @IsString() @MaxLength(100) reference?: string;
}

export class ExpenseListQueryDto {
  @IsOptional() @IsIn(['PENDING', 'APPROVED', 'REJECTED']) approvalStatus?:
    | 'PENDING'
    | 'APPROVED'
    | 'REJECTED';
  @IsOptional() @IsIn(['UNPAID', 'PARTIALLY_PAID', 'PAID']) paymentStatus?:
    | 'UNPAID'
    | 'PARTIALLY_PAID'
    | 'PAID';
}
