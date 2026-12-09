import { IsBoolean, IsInt, IsOptional, IsString, Min } from 'class-validator';

export class StartStockCountDto {
  @IsBoolean()
  allProducts!: boolean;
}

export class SaveStockCountLineDto {
  @IsOptional()
  @IsInt()
  @Min(0)
  actualQuantity?: number | null;

  @IsOptional()
  @IsString()
  remark?: string;
}
