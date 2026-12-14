import { Type } from 'class-transformer';
import { IsOptional, IsInt, Max, Min, IsNumber } from 'class-validator';

/** Largest page a list endpoint returns (F-044). */
export const MAX_PAGE_SIZE = 100;

export class PaginationQuery {
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @IsInt()
  @Min(1)
  page: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_SIZE)
  limit: number = 20;
}
