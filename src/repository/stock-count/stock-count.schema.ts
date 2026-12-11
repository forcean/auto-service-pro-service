import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types, Schema as MongooseSchema } from 'mongoose';

export type StockCountDocument = HydratedDocument<StockCountEntity>;
export type StockCountStatus = 'OPEN' | 'COMPLETED' | 'CANCELLED';

@Schema({ _id: false })
export class StockCountItem {
  @Prop({ type: MongooseSchema.Types.ObjectId, required: true })
  productId!: Types.ObjectId;

  @Prop({ required: true })
  sku!: string;

  @Prop({ required: true })
  productName!: string;

  @Prop({ required: true, min: 0 })
  systemQuantity!: number;

  @Prop({ min: 0 })
  actualQuantity?: number;

  @Prop()
  countedAt?: Date;

  @Prop()
  countedBy?: string;

  @Prop()
  remark?: string;

  @Prop()
  variance?: number;
}

@Schema({ collection: 'stock_counts', timestamps: true })
export class StockCountEntity {
  @Prop({ type: MongooseSchema.Types.ObjectId, index: true })
  branchId?: Types.ObjectId;

  @Prop({ required: true, unique: true, index: true })
  countNo!: string;

  @Prop({
    type: String,
    enum: ['OPEN', 'COMPLETED', 'CANCELLED'],
    required: true,
  })
  status!: StockCountStatus;

  @Prop({ type: [StockCountItem], required: true })
  items!: StockCountItem[];

  @Prop({ required: true, min: 1 })
  itemCount!: number;

  @Prop({ required: true })
  startedAt!: Date;

  @Prop({ required: true })
  startedBy!: string;

  @Prop()
  completedAt?: Date;

  @Prop()
  completedBy?: string;

  @Prop()
  cancelledAt?: Date;

  @Prop()
  cancelledBy?: string;

  @Prop()
  updatedBy?: string;
}

export const StockCountSchema = SchemaFactory.createForClass(StockCountEntity);
StockCountSchema.index(
  { status: 1 },
  { unique: true, partialFilterExpression: { status: 'OPEN' } },
);
StockCountSchema.index({ createdAt: -1 });
