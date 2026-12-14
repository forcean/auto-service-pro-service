import { MAX_PAGE_SIZE } from '../dto/pagination.dto';

/** Page, limit and skip for a list query; the limit is clamped to MAX_PAGE_SIZE. */
export function getPagination(pagination: { page?: number; limit?: number }) {
  const page = pagination?.page && pagination.page > 0 ? pagination.page : 1;
  const requested =
    pagination?.limit && pagination.limit > 0 ? pagination.limit : 10;
  const limit = Math.min(requested, MAX_PAGE_SIZE);

  const skip = (page - 1) * limit;

  return { page, limit, skip };
}
