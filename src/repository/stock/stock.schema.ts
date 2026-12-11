import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types, Schema as MongooseSchema } from 'mongoose';

export type StockDocument = HydratedDocument<StockEntity>;

@Schema({
  collection: 'stocks',
  timestamps: true,
})
export class StockEntity {
  /** Operational branch assignment; unset for the current single-branch setup. */
  @Prop({ type: MongooseSchema.Types.ObjectId, index: true })
  branchId?: Types.ObjectId;

  /**
   * Product Reference
   */
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'Product',
    required: true,
  })
  productId!: Types.ObjectId;

  /**
   * SKU Snapshot
   * เก็บซ้ำจาก Product เพื่อ Search และ Export
   */
  @Prop({
    type: String,
    required: true,
    uppercase: true,
    trim: true,
  })
  sku!: string;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'Warehouse',
    default: null,
  })
  warehouseId?: Types.ObjectId | null;

  /**
   * จำนวนคงเหลือทั้งหมด
   */
  @Prop({
    type: Number,
    required: true,
    default: 0,
    min: 0,
  })
  quantity!: number;

  @Prop({ type: Number, min: 0, default: 0 })
  averageCost!: number;

  /**
   * จำนวนที่ถูกจองไว้
   */
  @Prop({
    type: Number,
    required: true,
    default: 0,
    min: 0,
  })
  reserved!: number;

  /**
   * แจ้งเตือนของใกล้หมด
   */
  @Prop({
    type: Number,
    required: true,
    default: 5,
    min: 0,
  })
  minStock!: number;

  @Prop({
    type: Boolean,
    default: false,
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

export const StockSchema = SchemaFactory.createForClass(StockEntity);

StockSchema.index(
  {
    productId: 1,
  },
  {
    unique: true,
  },
);

StockSchema.index({
  sku: 1,
});

StockSchema.index({
  warehouseId: 1,
});

StockSchema.index({
  isDeleted: 1,
});
