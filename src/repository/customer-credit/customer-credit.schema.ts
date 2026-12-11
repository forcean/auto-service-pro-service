import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types, Schema as MongooseSchema } from 'mongoose';
import { CustomerEntity } from '../customer/customer.schema';
import { InvoiceEntity } from '../invoice/invoice.schema';

export type CustomerCreditDocument = HydratedDocument<CustomerCreditEntity>;

@Schema({ _id: false })
export class CustomerCreditAllocation {
  @Prop({ required: true })
  invoiceNo!: string;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: InvoiceEntity.name,
    required: true,
  })
  invoiceId!: Types.ObjectId;

  @Prop({ required: true, min: 0.01 })
  amount!: number;

  @Prop({ required: true })
  allocatedBy!: string;

  @Prop({ default: Date.now })
  allocatedAt!: Date;
}

@Schema({ timestamps: true, collection: 'customer_credits' })
export class CustomerCreditEntity {
  /** Operational branch assignment; unset for the current single-branch setup. */
  @Prop({ type: MongooseSchema.Types.ObjectId, index: true })
  branchId?: Types.ObjectId;

  @Prop({ type: String })
  idempotencyKey?: string;

  @Prop({ type: String, required: true, unique: true, index: true })
  creditNo!: string;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: CustomerEntity.name,
    required: true,
    index: true,
  })
  customerId!: Types.ObjectId;

  @Prop({ required: true })
  sourceWorkOrderNo!: string;

  @Prop({ required: true })
  sourceInvoiceNo!: string;

  @Prop({ required: true })
  sourcePaymentNo!: string;

  @Prop({ required: true, min: 0.01 })
  amount!: number;

  @Prop({ default: 0, min: 0 })
  usedAmount!: number;

  @Prop({ type: [CustomerCreditAllocation], default: [] })
  allocations!: CustomerCreditAllocation[];

  @Prop({ required: true })
  createdBy!: string;

  @Prop({ default: false, index: true })
  isDeleted!: boolean;
}

export const CustomerCreditSchema =
  SchemaFactory.createForClass(CustomerCreditEntity);
CustomerCreditSchema.index({ customerId: 1, isDeleted: 1, createdAt: 1 });
CustomerCreditSchema.index(
  { idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: 'string' } },
  },
);
