import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type SupplierDocument = HydratedDocument<SupplierEntity>;

@Schema({ collection: 'suppliers', timestamps: true })
export class SupplierEntity {
  @Prop({ required: true, trim: true })
  name!: string;

  @Prop({ trim: true })
  taxId?: string;

  @Prop({ trim: true })
  contactName?: string;

  @Prop({ trim: true })
  phone?: string;

  @Prop({ trim: true })
  email?: string;

  @Prop({ trim: true })
  address?: string;

  @Prop({ default: true })
  active!: boolean;

  @Prop({ required: true })
  createdBy!: string;
}

export const SupplierSchema = SchemaFactory.createForClass(SupplierEntity);
