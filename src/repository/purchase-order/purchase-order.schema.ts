import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types, Schema as MongooseSchema } from 'mongoose';
import { SupplierEntity } from '../supplier/supplier.schema';

export type PurchaseOrderDocument = HydratedDocument<PurchaseOrderEntity>;
export type PurchaseOrderStatus =
  | 'PENDING_APPROVAL'
  | 'APPROVED'
  | 'REJECTED'
  | 'PARTIALLY_RECEIVED'
  | 'RECEIVED';

@Schema({ _id: false })
export class PurchaseOrderLine {
  @Prop({ type: MongooseSchema.Types.ObjectId, required: true })
  productId!: Types.ObjectId;

  @Prop({ required: true })
  sku!: string;

  @Prop({ required: true })
  description!: string;

  @Prop({ required: true, min: 1 })
  quantity!: number;

  @Prop({ required: true, default: 0, min: 0 })
  receivedQuantity!: number;

  @Prop({ required: true, min: 0 })
  unitCost!: number;
}

@Schema({ _id: false })
export class PurchaseOrderReceiptAllocation {
  @Prop({ required: true })
  issueNo!: string;

  @Prop({ required: true })
  workOrderNo!: string;

  @Prop({ required: true })
  taskNo!: string;

  @Prop({ required: true, min: 1 })
  quantity!: number;
}

@Schema({ _id: false })
export class PurchaseOrderReceipt {
  @Prop()
  idempotencyKey?: string;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true })
  productId!: Types.ObjectId;

  @Prop({ required: true, min: 1 })
  quantity!: number;

  @Prop({ required: true })
  receivedAt!: Date;

  @Prop({ required: true })
  receivedBy!: string;

  @Prop({ type: [PurchaseOrderReceiptAllocation], default: [] })
  allocations!: PurchaseOrderReceiptAllocation[];
}

@Schema({ _id: false })
export class PurchaseOrderPayment {
  @Prop()
  idempotencyKey?: string;

  @Prop({ required: true }) paymentNo!: string;
  @Prop({ required: true, min: 0.01 }) amount!: number;
  @Prop({ required: true }) method!: string;
  @Prop() reference?: string;
  @Prop({ required: true }) paidAt!: Date;
  @Prop({ required: true }) paidBy!: string;
}

@Schema({ collection: 'purchase_orders', timestamps: true })
export class PurchaseOrderEntity {
  /** Operational branch assignment; unset for the current single-branch setup. */
  @Prop({ type: MongooseSchema.Types.ObjectId, index: true })
  branchId?: Types.ObjectId;

  @Prop({ required: true, unique: true, index: true })
  poNo!: string;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: SupplierEntity.name,
    required: true,
    index: true,
  })
  supplierId!: Types.ObjectId;

  @Prop({ type: [PurchaseOrderLine], required: true })
  items!: PurchaseOrderLine[];

  @Prop({ type: String, required: true, index: true })
  status!: PurchaseOrderStatus;

  @Prop({ required: true, min: 0 })
  subtotal!: number;

  @Prop()
  expectedDate?: Date;

  @Prop()
  note?: string;

  @Prop({ required: true })
  createdBy!: string;

  @Prop()
  approvedBy?: string;

  @Prop()
  approvedAt?: Date;

  @Prop()
  rejectedBy?: string;

  @Prop()
  rejectedAt?: Date;

  @Prop()
  rejectionReason?: string;

  @Prop({ type: [PurchaseOrderReceipt], default: [] })
  receipts!: PurchaseOrderReceipt[];

  @Prop({ default: 0, min: 0 })
  paidAmount!: number;

  @Prop({ type: [PurchaseOrderPayment], default: [] })
  payments!: PurchaseOrderPayment[];
}

export const PurchaseOrderSchema =
  SchemaFactory.createForClass(PurchaseOrderEntity);
PurchaseOrderSchema.index(
  { 'receipts.idempotencyKey': 1 },
  {
    unique: true,
    partialFilterExpression: { 'receipts.idempotencyKey': { $type: 'string' } },
  },
);
PurchaseOrderSchema.index(
  { 'payments.idempotencyKey': 1 },
  {
    unique: true,
    partialFilterExpression: { 'payments.idempotencyKey': { $type: 'string' } },
  },
);
