import { EPartIssueReason } from '../enums/part-issue.enum';
import { IPartIssueItemRequest } from '../interfaces/part-issue.interface';

/** Shape of a stored part-issue line, as read from the repository. */
export interface IStoredPartIssueItem {
  productId: { toString(): string };
  sku: string;
  productName: string;
  requestedQty: number;
  reservedQty: number;
  issuedQty: number;
  returnedQty?: number;
  reason: EPartIssueReason;
  isAdditionalCharge: boolean;
  unitPrice: number;
  remark?: string;
}

/**
 * Lines for a cancelled part issue: reservations are released (0) and
 * issued/returned quantities are kept, because they already moved stock.
 */
export function toCancelledItems(
  items: readonly IStoredPartIssueItem[],
): IPartIssueItemRequest[] {
  return items.map((item) => ({
    productId: item.productId.toString(),
    sku: item.sku,
    productName: item.productName,
    requestedQty: item.requestedQty,
    reservedQty: 0,
    issuedQty: item.issuedQty,
    returnedQty: item.returnedQty ?? 0,
    reason: item.reason,
    isAdditionalCharge: item.isAdditionalCharge,
    unitPrice: item.unitPrice,
    remark: item.remark,
  }));
}
