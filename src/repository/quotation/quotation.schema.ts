import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types, Schema as MongooseSchema } from 'mongoose';
import {
  EApprovalMethod,
  ECustomerDecision,
  EQuotationItemType,
  EQuotationStatus,
} from 'src/routes/quotation/enums/quotation.enum';
import { ProductsEntity } from '../products/products.schema';

export type QuotationDocument = HydratedDocument<QuotationEntity>;
@Schema({ _id: false })
export class QuotationItem {
  @Prop({
    type: String,
    enum: EQuotationItemType,
    required: true,
  })
  itemType!: EQuotationItemType;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: ProductsEntity.name,
  })
  productId?: Types.ObjectId;

  // Snapshot
  @Prop()
  sku?: string;

  @Prop({
    required: true,
  })
  description!: string;

  @Prop({
    required: true,
  })
  quantity!: number;

  @Prop({
    required: true,
  })
  unitPrice!: number;

  @Prop({
    default: 0,
  })
  discountAmount!: number;

  @Prop({
    required: true,
  })
  totalAmount!: number;

  @Prop()
  remark?: string;
}

export const QuotationItemSchema = SchemaFactory.createForClass(QuotationItem);

@Schema({ _id: false })
export class ApprovalHistory {
  @Prop({
    type: String,
    enum: ECustomerDecision,
    required: true,
  })
  decision!: ECustomerDecision;

  @Prop()
  customerName!: string;

  @Prop({
    type: String,
    enum: EApprovalMethod,
  })
  method!: EApprovalMethod;

  // Holds the acting user's publicId (free text), not an ObjectId ref.
  @Prop({ type: String })
  approvedBy!: string;

  @Prop({
    default: Date.now,
  })
  approvedAt!: Date;

  @Prop()
  note?: string;
}

@Schema({
  timestamps: true,
  collection: 'quotations',
})
export class QuotationEntity {
  /** Operational branch assignment; unset for the current single-branch setup. */
  @Prop({ type: MongooseSchema.Types.ObjectId, index: true })
  branchId?: Types.ObjectId;

  @Prop({
    required: true,
    unique: true,
    index: true,
  })
  quotationNo!: string;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'WorkOrderEntity',
    required: true,
    index: true,
  })
  workOrderId!: Types.ObjectId;

  @Prop({
    type: String,
    enum: EQuotationStatus,
    default: EQuotationStatus.DRAFT,
    index: true,
  })
  status!: EQuotationStatus;

  // รองรับ Revision
  @Prop({
    default: 1,
  })
  version!: number;

  @Prop({
    default: true,
  })
  isLatest!: boolean;

  @Prop({ type: MongooseSchema.Types.ObjectId })
  additionalProblemId?: Types.ObjectId;

  // Summary
  @Prop({
    default: 0,
  })
  partTotal!: number;

  @Prop({
    default: 0,
  })
  laborTotal!: number;

  @Prop({
    default: 0,
  })
  serviceTotal!: number;

  @Prop({
    default: 0,
  })
  grandTotal!: number;

  @Prop()
  validUntil?: Date;

  @Prop()
  customerRemark?: string;

  @Prop()
  internalRemark?: string;

  @Prop({
    type: [ApprovalHistory],
    default: [],
  })
  approvalHistory!: ApprovalHistory[];

  @Prop({
    default: true,
  })
  includeVat!: boolean;

  @Prop({
    default: 7,
  })
  taxPercent!: number;

  @Prop({ maxlength: 500 })
  taxExemptReason?: string;

  @Prop({
    default: 0,
  })
  discountAmount!: number;

  @Prop({
    default: 0,
  })
  vatAmount!: number;

  @Prop({
    type: [QuotationItemSchema],
    default: [],
  })
  items!: QuotationItem[];

  // Holds the acting user's publicId (free text), not an ObjectId ref.
  @Prop({ type: String })
  createdBy!: string;

  // Holds the acting user's publicId (free text), not an ObjectId ref.
  @Prop({ type: String })
  updatedBy?: string;

  @Prop({
    default: false,
  })
  isDeleted!: boolean;

  createdAt!: Date;
  updatedAt!: Date;
}

export const QuotationSchema = SchemaFactory.createForClass(QuotationEntity);

QuotationSchema.index({ version: 1 });
QuotationSchema.index({ isLatest: 1 });
QuotationSchema.index({ createdAt: -1 });
// D-3: the latest quotation of a work order.
QuotationSchema.index({ workOrderId: 1, isLatest: 1 });
