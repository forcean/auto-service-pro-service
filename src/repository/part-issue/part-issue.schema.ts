import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types, Schema as MongooseSchema } from 'mongoose';

import { WorkOrderEntity } from '../work-order/work-order.schema';
import { ProductsEntity } from '../products/products.schema';
import { QuotationEntity } from '../quotation/quotation.schema';
import {
  EPartIssueReason,
  EPartIssueStatus,
} from 'src/routes/part-issue/enums/part-issue.enum';

export type PartIssueDocument = HydratedDocument<PartIssueEntity>;

/**
 * Item ที่ Store จ่ายออกมา
 *
 * 1 PartIssue สามารถมีหลายรายการได้
 *
 * เช่น
 * PartIssue PI2026000001
 *   - Brake Pad x 1
 *   - Brake Disc x 2
 */
@Schema({ _id: false })
export class PartIssueItem {
  [x: string]: any;
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: ProductsEntity.name,
    required: true,
  })
  productId!: Types.ObjectId;

  @Prop({
    required: true,
    uppercase: true,
    trim: true,
  })
  sku!: string;

  @Prop({
    required: true,
    trim: true,
  })
  productName!: string;

  @Prop({
    required: true,
    min: 1,
  })
  requestedQty!: number;

  @Prop({
    required: true,
    min: 0,
    default: 0,
  })
  reservedQty!: number;

  @Prop({
    required: true,
    min: 0,
    default: 0,
  })
  issuedQty!: number;

  @Prop({ type: Number, required: true, min: 0, default: 0 })
  returnedQty!: number;

  @Prop({ type: String, enum: EPartIssueReason, required: true })
  reason!: EPartIssueReason;

  @Prop({ required: true, default: false })
  isAdditionalCharge!: boolean;

  @Prop({ required: true, min: 0 })
  unitPrice!: number;

  @Prop()
  remark?: string;
}

export const PartIssueItemSchema = SchemaFactory.createForClass(PartIssueItem);

@Schema({
  collection: 'part_issues',
  timestamps: true,
})
export class PartIssueEntity {
  /** Operational branch assignment; unset for the current single-branch setup. */
  @Prop({ type: MongooseSchema.Types.ObjectId, index: true })
  branchId?: Types.ObjectId;

  @Prop({
    required: true,
    unique: true,
    index: true,
    uppercase: true,
    trim: true,
  })
  issueNo!: string;

  @Prop({
    required: true,
    index: true,
  })
  workOrderNo!: string;

  @Prop({
    required: true,
    index: true,
  })
  taskNo!: string;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: QuotationEntity.name,
    index: true,
  })
  quotationId?: Types.ObjectId;

  @Prop({ index: true })
  quotationNo?: string;

  @Prop({
    type: [PartIssueItemSchema],
    required: true,
    default: [],
  })
  items!: PartIssueItem[];

  @Prop({
    type: String,
    enum: EPartIssueStatus,
    required: true,
    default: EPartIssueStatus.REQUESTED,
    index: true,
  })
  status!: EPartIssueStatus;

  // Holds the acting user's publicId (free text), not an ObjectId ref.
  @Prop({ type: String })
  requestedBy?: string;

  @Prop()
  requestedByName?: string;

  @Prop()
  requestedAt?: Date;

  // Holds the acting user's publicId (free text), not an ObjectId ref.
  @Prop({ type: String })
  issuedBy?: string;

  @Prop()
  issuedByName?: string;

  @Prop()
  issuedAt?: Date;

  @Prop({
    type: String,
    enum: EPartIssueReason,
  })
  reason?: EPartIssueReason;

  @Prop()
  remark?: string;

  @Prop({
    default: false,
    index: true,
  })
  isDeleted!: boolean;

  @Prop()
  createdBy?: string;

  @Prop()
  updatedBy?: string;

  @Prop()
  deletedBy?: string;

  @Prop()
  deletedDt?: Date;
}

export const PartIssueSchema = SchemaFactory.createForClass(PartIssueEntity);

PartIssueSchema.index({
  workOrderNo: 1,
  taskNo: 1,
  status: 1,
});

PartIssueSchema.index({
  status: 1,
  createdAt: -1,
});

PartIssueSchema.index({
  requestedBy: 1,
});

PartIssueSchema.index({
  issuedBy: 1,
});
