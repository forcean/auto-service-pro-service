import { EDocumentType, ESequenceType } from '../enums/document-type.enum';

export const DOCUMENT_PREFIX: Record<EDocumentType, string> = {
  [EDocumentType.WORK_ORDER]: 'WO',
  [EDocumentType.QUOTATION]: 'QT',
  [EDocumentType.INVOICE]: 'IV',
  [EDocumentType.PAYMENT]: 'PM',
  [EDocumentType.REFUND]: 'RF',
  [EDocumentType.CUSTOMER_CREDIT]: 'CC',
  [EDocumentType.PURCHASE_ORDER]: 'PO',
  [EDocumentType.STOCK_COUNT]: 'SC',
  [EDocumentType.EXPENSE]: 'EV',
  [EDocumentType.PAYMENT_VOUCHER]: 'PV',
  [EDocumentType.PART_ISSUE]: 'PI',
  [EDocumentType.WARRANTY_CLAIM]: 'WC',
  [EDocumentType.BILLING_APPROVAL]: 'BA',
};

export const SEQUENCE_PREFIX = {
  [ESequenceType.WORK_ORDER_TASK]: '-T',
};
