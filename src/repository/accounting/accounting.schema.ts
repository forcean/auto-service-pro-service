import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { EPaymentMethod } from 'src/routes/billing/enums/billing.enum';

export type AccountType =
  | 'ASSET'
  | 'LIABILITY'
  | 'EQUITY'
  | 'INCOME'
  | 'EXPENSE';

@Schema({ collection: 'accounts' })
export class AccountEntity {
  @Prop({ required: true, unique: true })
  code!: string;
  @Prop({ required: true })
  name!: string;
  @Prop({
    required: true,
    enum: ['ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE'],
  })
  type!: AccountType;
  @Prop({ default: true })
  active!: boolean;
  @Prop({ default: false })
  system!: boolean;
}
export type AccountDocument = HydratedDocument<AccountEntity>;
export const AccountSchema = SchemaFactory.createForClass(AccountEntity);

@Schema({ _id: false })
export class JournalLine {
  @Prop({ required: true })
  accountCode!: string;
  @Prop({ default: 0, min: 0 })
  debit!: number;
  @Prop({ default: 0, min: 0 })
  credit!: number;
  @Prop()
  memo?: string;
}

@Schema({ collection: 'journal_entries', timestamps: true })
export class JournalEntryEntity {
  @Prop()
  idempotencyKey?: string;

  @Prop({ required: true, index: true })
  date!: Date;
  @Prop({ required: true, index: true })
  period!: string;
  @Prop({ required: true })
  description!: string;
  @Prop({ required: true })
  sourceType!: string;
  @Prop({ required: true })
  sourceId!: string;
  @Prop({ type: [JournalLine], required: true })
  lines!: JournalLine[];
  @Prop({ required: true })
  createdBy!: string;
  @Prop()
  reversesSourceId?: string;
}
export type JournalEntryDocument = HydratedDocument<JournalEntryEntity>;
export const JournalEntrySchema =
  SchemaFactory.createForClass(JournalEntryEntity);
JournalEntrySchema.index({ sourceType: 1, sourceId: 1 }, { unique: true });
JournalEntrySchema.index(
  { idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: 'string' } },
  },
);

@Schema({ collection: 'accounting_periods' })
export class AccountingPeriodEntity {
  @Prop({ required: true, unique: true })
  period!: string;
  @Prop({ default: false })
  closed!: boolean;
  @Prop({ default: 0 })
  postingSequence!: number;
  @Prop()
  closedAt?: Date;
  @Prop()
  closedBy?: string;
}
export type AccountingPeriodDocument = HydratedDocument<AccountingPeriodEntity>;
export const AccountingPeriodSchema = SchemaFactory.createForClass(
  AccountingPeriodEntity,
);

@Schema({ collection: 'accounting_settings' })
export class AccountingSettingsEntity {
  @Prop({ required: true, unique: true })
  key!: string;
  @Prop({ required: true })
  startAt!: Date;
  @Prop({ required: true })
  activatedBy!: string;
}
export type AccountingSettingsDocument =
  HydratedDocument<AccountingSettingsEntity>;
export const AccountingSettingsSchema = SchemaFactory.createForClass(
  AccountingSettingsEntity,
);

@Schema({ collection: 'accounting_tax_invoice_profiles', timestamps: true })
export class TaxInvoiceProfileEntity {
  @Prop({ required: true, unique: true, default: 'DEFAULT' })
  key!: string;

  @Prop({ required: true, trim: true, maxlength: 200 })
  sellerName!: string;

  @Prop({ required: true, match: /^\d{13}$/ })
  taxId!: string;

  @Prop({ required: true, match: /^\d{5}$/ })
  branchNo!: string;

  @Prop({ required: true, trim: true, maxlength: 500 })
  address!: string;

  @Prop({ trim: true, maxlength: 50 })
  phone?: string;

  @Prop({ required: true })
  updatedBy!: string;
}
export type TaxInvoiceProfileDocument =
  HydratedDocument<TaxInvoiceProfileEntity>;
export const TaxInvoiceProfileSchema = SchemaFactory.createForClass(
  TaxInvoiceProfileEntity,
);

@Schema({ _id: false })
export class ExpensePaymentRecord {
  @Prop({ required: true })
  paymentNo!: string;

  @Prop({ required: true })
  idempotencyKey!: string;

  @Prop({ required: true, min: 0.01 })
  amount!: number;

  @Prop({ type: String, enum: EPaymentMethod, required: true })
  method!: EPaymentMethod;

  @Prop({ trim: true })
  reference?: string;

  @Prop({ required: true })
  paidBy!: string;

  @Prop({ default: Date.now })
  paidAt!: Date;
}

@Schema({ collection: 'expense_vouchers', timestamps: true })
export class ExpenseVoucherEntity {
  @Prop({ required: true, unique: true, index: true })
  expenseNo!: string;

  @Prop()
  idempotencyKey?: string;

  @Prop({ required: true, index: true })
  expenseDate!: Date;

  @Prop({ required: true, trim: true, maxlength: 500 })
  description!: string;

  @Prop({ required: true, trim: true, maxlength: 150 })
  payeeName!: string;

  @Prop({ required: true, trim: true, maxlength: 30 })
  expenseAccountCode!: string;

  @Prop({ trim: true, maxlength: 100 })
  supplierInvoiceNo?: string;

  @Prop({ trim: true, maxlength: 200 })
  supportingDocumentRef?: string;

  @Prop({ required: true, min: 0.01 })
  amountBeforeVat!: number;

  @Prop({ required: true, default: true })
  includeVat!: boolean;

  @Prop({ required: true, default: 7 })
  taxPercent!: number;

  @Prop({ required: true, default: 0 })
  vatAmount!: number;

  @Prop({ trim: true, maxlength: 500 })
  taxExemptReason?: string;

  @Prop({ required: true, min: 0.01 })
  netAmount!: number;

  @Prop({
    required: true,
    enum: ['PENDING', 'APPROVED', 'REJECTED'],
    default: 'PENDING',
    index: true,
  })
  approvalStatus!: 'PENDING' | 'APPROVED' | 'REJECTED';

  @Prop({
    required: true,
    enum: ['UNPAID', 'PARTIALLY_PAID', 'PAID'],
    default: 'UNPAID',
    index: true,
  })
  paymentStatus!: 'UNPAID' | 'PARTIALLY_PAID' | 'PAID';

  @Prop({ default: 0, min: 0 })
  paidAmount!: number;

  @Prop({ type: [ExpensePaymentRecord], default: [] })
  payments!: ExpensePaymentRecord[];

  @Prop({ required: true })
  createdBy!: string;

  @Prop()
  approvedBy?: string;

  @Prop()
  approvedAt?: Date;

  @Prop({ maxlength: 500 })
  approvalNote?: string;

  @Prop()
  rejectedBy?: string;

  @Prop()
  rejectedAt?: Date;

  @Prop({ maxlength: 500 })
  rejectionReason?: string;
}
export type ExpenseVoucherDocument = HydratedDocument<ExpenseVoucherEntity>;
export const ExpenseVoucherSchema =
  SchemaFactory.createForClass(ExpenseVoucherEntity);
ExpenseVoucherSchema.index({ expenseDate: -1, createdAt: -1 });
ExpenseVoucherSchema.index(
  { idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: 'string' } },
  },
);
ExpenseVoucherSchema.index(
  { 'payments.idempotencyKey': 1 },
  {
    unique: true,
    partialFilterExpression: { 'payments.idempotencyKey': { $type: 'string' } },
  },
);
