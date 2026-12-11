import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types, Schema as MongooseSchema } from 'mongoose';
import { WorkOrderEntity } from '../work-order/work-order.schema';
import { QuotationEntity } from '../quotation/quotation.schema';
import {
  EInvoiceItemType,
  EInvoiceStatus,
  EPaymentMethod,
} from 'src/routes/billing/enums/billing.enum';

export type InvoiceDocument = HydratedDocument<InvoiceEntity>;

@Schema({ _id: false })
export class InvoiceItem {
  @Prop({ type: String, enum: EInvoiceItemType, required: true })
  itemType!: EInvoiceItemType;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'ProductsEntity' })
  productId?: Types.ObjectId;

  @Prop()
  sku?: string;

  @Prop({ required: true })
  description!: string;

  @Prop({ required: true, min: 1 })
  quantity!: number;

  @Prop({ required: true, min: 0 })
  unitPrice!: number;

  @Prop({ default: 0, min: 0 })
  discountAmount!: number;

  @Prop({ required: true, min: 0 })
  totalAmount!: number;

  @Prop()
  sourcePartIssueNo?: string;

  @Prop({ type: [String], default: [] })
  sourcePartIssueNos?: string[];
}

@Schema({ _id: false })
export class PaymentRecord {
  @Prop()
  idempotencyKey?: string;

  @Prop({ required: true, unique: false })
  paymentNo!: string;

  @Prop({ required: true, min: 0.01 })
  amount!: number;

  @Prop({ type: String, enum: EPaymentMethod, required: true })
  method!: EPaymentMethod;

  @Prop()
  reference?: string;
  @Prop()
  note?: string;

  @Prop({ required: true })
  receivedBy!: string;

  @Prop({ default: Date.now })
  paidAt!: Date;
}

@Schema({ _id: false })
export class RefundRecord {
  @Prop()
  idempotencyKey?: string;

  @Prop({ required: true })
  refundNo!: string;

  @Prop({ required: true, min: 0.01 })
  amount!: number;

  @Prop({ required: true })
  reason!: string;

  // Stored for cash-drawer reconciliation. Old records without this field are
  // intentionally reported as "unclassified" instead of being guessed.
  @Prop({ type: String, enum: EPaymentMethod, default: EPaymentMethod.CASH })
  method!: EPaymentMethod;

  @Prop({ required: true })
  refundedBy!: string;

  @Prop({ default: Date.now })
  refundedAt!: Date;
}

@Schema({ _id: false })
export class BillingPartySnapshot {
  @Prop()
  name?: string;

  @Prop()
  phone?: string;

  @Prop()
  taxId?: string;

  @Prop()
  address?: string;

  @Prop()
  branchNo?: string;
}

@Schema({ _id: false })
export class VehicleSnapshot {
  @Prop()
  licensePlate?: string;

  @Prop()
  province?: string;

  @Prop()
  brand?: string;

  @Prop()
  model?: string;
}

@Schema({ _id: false })
export class InvoiceAuditEvent {
  @Prop({ required: true })
  action!:
    | 'ISSUED'
    | 'PREPAYMENT_APPLIED'
    | 'CUSTOMER_CREDIT_APPLIED'
    | 'PAYMENT_RECEIVED'
    | 'VOIDED'
    | 'REFUNDED'
    | 'REISSUED';

  @Prop()
  referenceNo?: string;

  @Prop()
  note?: string;

  @Prop()
  performedBy?: string;

  @Prop({ default: Date.now })
  occurredAt!: Date;
}

@Schema({ _id: false })
export class AppliedPrepayment {
  @Prop({ required: true })
  paymentNo!: string;

  @Prop({ type: String, enum: ['DEPOSIT', 'PROGRESS'], required: true })
  type!: 'DEPOSIT' | 'PROGRESS';

  @Prop({ required: true, min: 0.01 })
  amount!: number;
}

@Schema({ _id: false })
export class AppliedCustomerCredit {
  @Prop({ required: true })
  creditNo!: string;

  @Prop({ required: true, min: 0.01 })
  amount!: number;
}

@Schema({ timestamps: true, collection: 'invoices' })
export class InvoiceEntity {
  /** Operational branch assignment; unset for the current single-branch setup. */
  @Prop({ type: MongooseSchema.Types.ObjectId, index: true })
  branchId?: Types.ObjectId;

  @Prop({ required: true, unique: true, index: true }) invoiceNo!: string;
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: WorkOrderEntity.name,
    required: true,
  })
  workOrderId!: Types.ObjectId;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: QuotationEntity.name,
    required: true,
    index: true,
  })
  quotationId!: Types.ObjectId;

  @Prop({ required: true, index: true })
  workOrderNo!: string;

  @Prop({ type: BillingPartySnapshot, _id: false })
  billingParty?: BillingPartySnapshot;

  @Prop({ type: VehicleSnapshot, _id: false })
  vehicleSnapshot?: VehicleSnapshot;

  @Prop({
    type: String,
    enum: EInvoiceStatus,
    default: EInvoiceStatus.ISSUED,
    index: true,
  })
  status!: EInvoiceStatus;

  @Prop({ type: [InvoiceItem], default: [] })
  items!: InvoiceItem[];

  @Prop({ default: 0 })
  partTotal!: number;

  @Prop({ default: 0 })
  laborTotal!: number;

  @Prop({ default: 0 })
  serviceTotal!: number;

  @Prop({ default: 0 })
  discountAmount!: number;

  @Prop({ default: 0 })
  vatAmount!: number;

  @Prop({ default: true })
  includeVat!: boolean;

  @Prop({ default: 7 })
  taxPercent!: number;

  @Prop({ maxlength: 500 })
  taxExemptReason?: string;

  @Prop({ default: 0 })
  grandTotal!: number;

  @Prop({ default: 0 })
  paidAmount!: number;

  @Prop({ default: 0 })
  prepaymentAppliedAmount!: number;

  @Prop({ type: [AppliedPrepayment], default: [] })
  appliedPrepayments!: AppliedPrepayment[];

  @Prop({ default: 0 })
  customerCreditAppliedAmount!: number;

  @Prop({ type: [AppliedCustomerCredit], default: [] })
  appliedCustomerCredits!: AppliedCustomerCredit[];

  @Prop({ type: [PaymentRecord], default: [] }) payments!: PaymentRecord[];

  @Prop({ type: [RefundRecord], default: [] }) refunds!: RefundRecord[];

  @Prop({ default: 0 })
  refundedAmount!: number;

  @Prop({ type: [InvoiceAuditEvent], default: [] })
  auditEvents!: InvoiceAuditEvent[];

  @Prop({ required: true })
  createdBy!: string;

  @Prop()
  updatedBy?: string;

  @Prop({ default: false, index: true })
  isDeleted!: boolean;
}

export const InvoiceSchema = SchemaFactory.createForClass(InvoiceEntity);
InvoiceSchema.index(
  { workOrderId: 1 },
  { unique: true, partialFilterExpression: { isDeleted: false } },
);
InvoiceSchema.index(
  { 'refunds.idempotencyKey': 1 },
  {
    unique: true,
    partialFilterExpression: { 'refunds.idempotencyKey': { $type: 'string' } },
  },
);
InvoiceSchema.index({ status: 1, createdAt: -1 });
InvoiceSchema.index(
  { 'payments.idempotencyKey': 1 },
  {
    unique: true,
    partialFilterExpression: { 'payments.idempotencyKey': { $type: 'string' } },
  },
);
