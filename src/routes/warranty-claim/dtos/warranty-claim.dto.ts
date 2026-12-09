import { Transform, Type } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';

import { WARRANTY_PERIOD_DAYS_OPTIONS } from 'src/common/constants/warranty-policy.constant';
import type { WarrantyPeriodDays } from 'src/common/constants/warranty-policy.constant';
import type { WarrantyClaimStatus } from 'src/repository/warranty-claim/warranty-claim.schema';

export class CreateWarrantyClaimDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  workOrderNo!: string;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  description!: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @IsIn([...WARRANTY_PERIOD_DAYS_OPTIONS])
  @Min(1)
  warrantyDays?: WarrantyPeriodDays;
}

export class ApproveWarrantyClaimDto {
  @Transform(({ value }) => {
    if (value == null || value === '') return value;
    return Number(value);
  })
  @IsInt()
  @Min(0)
  mileage!: number;
}

export class RejectWarrantyClaimDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

export class WarrantyClaimQueryDto {
  @IsOptional()
  @IsEnum(['OPEN', 'APPROVED', 'REJECTED', 'CLOSED'])
  status?: WarrantyClaimStatus;
}
