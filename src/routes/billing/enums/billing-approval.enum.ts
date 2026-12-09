/** Billing actions that need a second person's approval (F-063, D16). */
export enum EBillingApprovalType {
  INVOICE_VOID = 'INVOICE_VOID',
  INVOICE_REFUND = 'INVOICE_REFUND',
  PREPAYMENT_REFUND = 'PREPAYMENT_REFUND',
}

export enum EBillingApprovalStatus {
  PENDING = 'PENDING',
  APPROVED = 'APPROVED',
  REJECTED = 'REJECTED',
}
