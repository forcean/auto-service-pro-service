import { roundMoney } from 'src/common/utils/money.util';

export interface IPartIssueBillingRecord {
  issueNo: string;
  status?: string;
  items?: Array<{
    productId: string | { toString(): string };
    issuedQty: number;
    returnedQty?: number;
    unitPrice?: number;
    productName?: string;
    sku?: string;
    reason?: string;
    isAdditionalCharge?: boolean;
  }>;
}

export interface IAggregatedIssuedPart {
  quantity: number;
  unitPrice: number;
  description: string;
  issueNo: string;
  issueNos: string[];
  productId: string;
  sku?: string;
}

export function aggregateBillableIssuedParts(
  issues: readonly IPartIssueBillingRecord[],
): Map<string, IAggregatedIssuedPart> {
  const parts = new Map<string, IAggregatedIssuedPart>();
  for (const issue of issues) {
    for (const item of issue.items ?? []) {
      if (
        item.issuedQty <= 0 ||
        (item.reason === 'ADDITIONAL' && item.isAdditionalCharge !== true)
      ) {
        continue;
      }

      const productId =
        typeof item.productId === 'string'
          ? item.productId
          : item.productId.toString();
      const current = parts.get(productId);
      // Returned parts went back to stock, so only the net quantity is billable.
      // A fully returned part stays in the map with quantity 0: it was issued,
      // so invoicing is not blocked, but nothing is charged for it.
      const billableQty = getNetIssuedQty(item);
      parts.set(productId, {
        quantity: (current?.quantity ?? 0) + billableQty,
        unitPrice: Number(item.unitPrice ?? 0),
        description: item.productName ?? '',
        issueNo: current?.issueNo ?? issue.issueNo,
        issueNos: current?.issueNos.includes(issue.issueNo)
          ? current.issueNos
          : [...(current?.issueNos ?? []), issue.issueNo],
        productId,
        sku: item.sku,
      });
    }
  }
  return parts;
}

export function getNetIssuedQty(item: {
  issuedQty: number;
  returnedQty?: number;
}): number {
  return Math.max(0, item.issuedQty - (item.returnedQty ?? 0));
}

export function calculateLaborFactor(
  tasks: Array<{ estimateMinute?: number; actualMinute?: number }>,
) {
  const estimated = tasks.reduce(
    (sum, task) => sum + Number(task.estimateMinute ?? 0),
    0,
  );
  const actual = tasks.reduce(
    (sum, task) => sum + Number(task.actualMinute ?? 0),
    0,
  );
  return estimated > 0 && actual > 0 ? actual / estimated : 1;
}

export function calculateLineAmount(
  quantity: number,
  unitPrice: number,
  discountAmount = 0,
) {
  const gross = quantity * unitPrice;
  if (discountAmount < 0 || discountAmount > gross) {
    throw new Error('Line discount cannot exceed gross amount');
  }
  return Number((gross - discountAmount).toFixed(2));
}

/**
 * Owner decision D9: the quotation's header discount is shared in proportion
 * to what is actually billed. The share is capped at the quoted discount, so
 * a labour overrun never raises the discount, and never exceeds the invoice
 * subtotal.
 */
export function prorateHeaderDiscount(
  headerDiscount: number,
  invoiceSubtotal: number,
  quotationSubtotal: number,
): number {
  if (headerDiscount <= 0 || invoiceSubtotal <= 0 || quotationSubtotal <= 0) {
    return 0;
  }
  const billedShare = Math.min(invoiceSubtotal / quotationSubtotal, 1);
  return roundMoney(Math.min(headerDiscount * billedShare, invoiceSubtotal));
}

export function hasUnresolvedPartIssues(
  issues: ReadonlyArray<{ status: string }>,
): boolean {
  return issues.some(
    (issue) => issue.status !== 'ISSUED' && issue.status !== 'CANCELLED',
  );
}

export interface IAvailableCustomerCredit {
  _id: { toString(): string };
  creditNo: string;
  amount: number;
  usedAmount?: number;
}

export function allocateCustomerCredits(
  credits: readonly IAvailableCustomerCredit[],
  amountToApply: number,
) {
  let remaining = Math.max(0, amountToApply);
  const allocations: Array<{
    creditId: string;
    creditNo: string;
    amount: number;
  }> = [];

  for (const credit of credits) {
    if (remaining <= 0) break;
    const available = Math.max(
      0,
      Number(credit.amount) - Number(credit.usedAmount ?? 0),
    );
    const amount = Math.min(available, remaining);
    if (amount <= 0) continue;
    allocations.push({
      creditId: credit._id.toString(),
      creditNo: credit.creditNo,
      amount,
    });
    remaining -= amount;
  }

  const appliedAmount = Number(
    allocations
      .reduce((sum, allocation) => sum + allocation.amount, 0)
      .toFixed(2),
  );
  return {
    allocations,
    appliedAmount,
    remainingAmount: Number(Math.max(0, remaining).toFixed(2)),
  };
}

export function getPaymentDateRange(paidFrom?: string, paidTo?: string) {
  const toDate = (value: string, endOfDay: boolean): Date => {
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      const time = endOfDay ? '23:59:59.999' : '00:00:00.000';
      return new Date(`${value}T${time}+07:00`);
    }
    return new Date(value);
  };

  return {
    ...(paidFrom ? { from: toDate(paidFrom, false) } : {}),
    ...(paidTo ? { to: toDate(paidTo, true) } : {}),
  };
}
