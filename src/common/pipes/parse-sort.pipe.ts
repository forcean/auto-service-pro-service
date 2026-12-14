import { PipeTransform } from '@nestjs/common';
import { BusinessException } from '../exceptions/business.exception';

export type SortOrder = 'asc' | 'desc';

export interface SortCriterial {
  [key: string]: SortOrder;
}

export function validateSortPattern(pattern: string) {
  const regex = /^(\w+\.(asc|desc))(,\w+\.(asc|desc))*$/;

  return regex.test(pattern);
}

export function parseSortString(sortString: string): SortCriterial {
  if (typeof sortString === 'object') return sortString;
  const criteria: SortCriterial = {};
  const parts = sortString.split(',');

  parts.forEach((part) => {
    const [key, order] = part.split('.');
    criteria[key] = order as SortOrder;
  });

  return criteria;
}

/**
 * Parses `?sort=field.asc,other.desc`. A malformed value or, when the route
 * lists its sortable fields, any other field answers 400 (F-047); it used to
 * throw a plain Error and answer 500, and accepted any field name.
 */
export class ParseSortPipe implements PipeTransform {
  constructor(private readonly allowedFields?: readonly string[]) {}

  transform(value: unknown): SortCriterial | null {
    if (value === '' || value === null || value === undefined) return null;
    if (typeof value !== 'string' || !validateSortPattern(value)) {
      throw new BusinessException(
        '4000',
        'sort must look like field.asc or field.desc, separated by commas',
      );
    }
    const criteria = parseSortString(value);
    const unsupported = this.allowedFields
      ? Object.keys(criteria).filter(
          (field) => !this.allowedFields!.includes(field),
        )
      : [];
    if (unsupported.length) {
      throw new BusinessException(
        '4000',
        `Cannot sort by ${unsupported.join(', ')}`,
      );
    }
    return criteria;
  }
}

/** Fields each list may be sorted by. */
export const SORTABLE_FIELDS = {
  quotations: [
    'quotationNo',
    'version',
    'grandTotal',
    'status',
    'validUntil',
    'createdAt',
    'updatedAt',
  ],
  products: ['name', 'sku', 'brandId', 'isStocked', 'createdDt', 'updatedDt'],
  workOrders: [
    'workOrderNo',
    'status',
    'mileage',
    'checkInDate',
    'expectedFinishDate',
    'deliveredAt',
    'createdAt',
    'updatedAt',
  ],
  partIssues: ['issueNo', 'workOrderNo', 'status', 'createdAt', 'updatedAt'],
  tasks: [
    'taskNo',
    'workOrderNo',
    'status',
    'sortOrder',
    'estimateMinute',
    'plannedStartDate',
    'plannedFinishDate',
    'startedAt',
    'finishedAt',
    'createdAt',
    'updatedAt',
  ],
  invoices: [
    'invoiceNo',
    'workOrderNo',
    'status',
    'grandTotal',
    'paidAmount',
    'createdAt',
    'updatedAt',
  ],
} as const;
