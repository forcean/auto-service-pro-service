import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types, Schema as MongooseSchema } from 'mongoose';
import { WorkOrderEntity } from '../work-order/work-order.schema';
import {
  EPaymentMethod,
  EWorkOrderPaymentType,
} from 'src/routes/billing/enums/billing.enum';

export type WorkOrderPaymentDocument = HydratedDocument<WorkOrderPaymentEntity>;

@Schema({ _id: false })
export class WorkOrderPaymentRefund {
  @Prop()
  idempotencyKey?: string;

  @Prop({ required: true })
  refundNo!: string;

  @Prop({ required: true, min: 0.01 })
  amount!: number;

  @Prop({ required: true })
  reason!: string;

  @Prop({ type: String, enum: EPaymentMethod, required: true })
  method!: EPaymentMethod;

  @Prop({ required: true })
  invoiceNo!: string;

  @Prop({ required: true })
  refundedBy!: string;

  @Prop({ default: Date.now })
  refundedAt!: Date;
}

@Schema({ _id: false })
export class WorkOrderPaymentCreditTransfer {
  @Prop()
  idempotencyKey?: string;

  @Prop({ required: true })
  creditNo!: string;

  @Prop({ required: true, min: 0.01 })
  amount!: number;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true })
  customerId!: Types.ObjectId;

  @Prop({ required: true })
  invoiceNo!: string;

  @Prop({ required: true })
  transferredBy!: string;

  @Prop({ default: Date.now })
  transferredAt!: Date;
}

@Schema({ timestamps: true, collection: 'work_order_payments' })
export class WorkOrderPaymentEntity {
  /** Operational branch assignment; unset for the current single-branch setup. */
  @Prop({ type: MongooseSchema.Types.ObjectId, index: true })
  branchId?: Types.ObjectId;

  @Prop({ required: true, unique: true, index: true })
  paymentNo!: string;

  @Prop()
  idempotencyKey?: string;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: WorkOrderEntity.name,
    required: true,
    index: true,
  })
  workOrderId!: Types.ObjectId;

  @Prop({ required: true, index: true })
  workOrderNo!: string;

  @Prop({ type: String, enum: EWorkOrderPaymentType, required: true })
  type!: EWorkOrderPaymentType;

  @Prop({ required: true, min: 0.01 })
  amount!: number;

  @Prop({ default: 0, min: 0 })
  allocatedAmount!: number;

  @Prop({ default: 0, min: 0 })
  refundedAmount!: number;

  @Prop({ type: [WorkOrderPaymentRefund], default: [] })
  refunds!: WorkOrderPaymentRefund[];

  @Prop({ default: 0, min: 0 })
  creditedAmount!: number;

  @Prop({ type: [WorkOrderPaymentCreditTransfer], default: [] })
  creditTransfers!: WorkOrderPaymentCreditTransfer[];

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

  @Prop({ default: false, index: true })
  isDeleted!: boolean;
}

export const WorkOrderPaymentSchema = SchemaFactory.createForClass(
  WorkOrderPaymentEntity,
);
WorkOrderPaymentSchema.index({ workOrderNo: 1, paidAt: -1 });
WorkOrderPaymentSchema.index(
  { idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: 'string' } },
  },
);
WorkOrderPaymentSchema.index(
  { 'refunds.idempotencyKey': 1 },
  {
    unique: true,
    partialFilterExpression: { 'refunds.idempotencyKey': { $type: 'string' } },
  },
);
WorkOrderPaymentSchema.index(
  { 'creditTransfers.idempotencyKey': 1 },
  {
    unique: true,
    partialFilterExpression: {
      'creditTransfers.idempotencyKey': { $type: 'string' },
    },
  },
);
