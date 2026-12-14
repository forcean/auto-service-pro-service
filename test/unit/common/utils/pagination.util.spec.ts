import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { MAX_PAGE_SIZE, PaginationQuery } from 'src/common/dto/pagination.dto';
import { getPagination } from 'src/common/utils/pagination.util';

describe('page size limit (F-044)', () => {
  const errorsFor = (limit: string) =>
    validateSync(plainToInstance(PaginationQuery, { limit }));

  it('accepts a limit up to the maximum', () => {
    expect(errorsFor(String(MAX_PAGE_SIZE))).toHaveLength(0);
  });

  it('refuses a limit above the maximum', () => {
    expect(errorsFor(String(MAX_PAGE_SIZE + 1))).not.toHaveLength(0);
  });

  it('clamps the limit in getPagination', () => {
    expect(getPagination({ page: 3, limit: 5000 })).toEqual({
      page: 3,
      limit: MAX_PAGE_SIZE,
      skip: 2 * MAX_PAGE_SIZE,
    });
  });

  it('falls back to defaults for missing values', () => {
    expect(getPagination({})).toEqual({ page: 1, limit: 10, skip: 0 });
  });
});
