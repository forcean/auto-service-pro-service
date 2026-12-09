import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { EPaymentMethod } from 'src/routes/billing/enums/billing.enum';
import {
  EBillingApprovalStatus,
  EBillingApprovalType,
} from 'src/routes/billing/enums/billing-approval.enum';

export type BillingApprovalDocument = HydratedDocument<BillingApprovalEntity>;

/**
 * A requested invoice void or refund waiting for a second person (F-063).
 * Nothing is posted to the ledger until the request is approved.
 */
@Schema({ collection: 'billing_approval_requests', timestamps: true })
export class BillingApprovalEntity {
  @Prop({ required: true, unique: true })
  requestNo!: string;

  @Prop({ type: String, enum: EBillingApprovalType, required: true })
  type!: EBillingApprovalType;

  @Prop({
    type: String,
    enum: EBillingApprovalStatus,
    default: EBillingApprovalStatus.PENDING,
    index: true,
  })
  status!: EBillingApprovalStatus;

  /** Identifies the invoice or payment the request acts on. */
  @Prop({ required: true })
  targetKey!: string;

  @Prop()
  invoiceId?: string;

  @Prop()
  invoiceNo?: string;

  @Prop()
  workOrderNo?: string;

  @Prop()
  paymentNo?: string;

  @Prop({ min: 0.01 })
  amount?: number;

  @Prop({ type: String, enum: EPaymentMethod })
  method?: EPaymentMethod;

  @Prop({ required: true })
  reason!: string;

  @Prop()
  idempotencyKey?: string;

  @Prop({ required: true })
  requestedBy!: string;

  @Prop({ required: true })
  requestedAt!: Date;

  @Prop()
  decidedBy?: string;

  @Prop()
  decidedAt?: Date;

  @Prop()
  decisionNote?: string;

  /** The refund number or invoice number produced on approval. */
  @Prop()
  resultRef?: string;

  createdAt?: Date;
  updatedAt?: Date;
}

export const BillingApprovalSchema = SchemaFactory.createForClass(
  BillingApprovalEntity,
);

// One open request per invoice or payment, so two pending requests cannot
// both be approved against the same balance.
BillingApprovalSchema.index(
  { targetKey: 1 },
  {
    name: 'uniq_pending_billing_approval_per_target',
    unique: true,
    partialFilterExpression: { status: EBillingApprovalStatus.PENDING },
  },
);
BillingApprovalSchema.index(
  { idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: 'string' } },
  },
);
BillingApprovalSchema.index({ status: 1, createdAt: -1 });
