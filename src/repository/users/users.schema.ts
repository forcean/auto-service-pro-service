import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types, Schema as MongooseSchema } from 'mongoose';

@Schema({ collection: 'users' })
export class UsersEntity {
  /** Operational branch assignment; unset for the current single-branch setup. */
  @Prop({ type: MongooseSchema.Types.ObjectId, index: true })
  branchId?: Types.ObjectId;

  @Prop({ type: String })
  id!: string;

  @Prop({ type: String })
  publicId!: string;

  @Prop({ type: String })
  credentialId!: string;

  @Prop({ type: String })
  email!: string;

  @Prop({ type: String })
  phoneNumber!: string;

  @Prop({ type: String })
  firstname!: string;

  @Prop({ type: String })
  lastname!: string;

  @Prop({ type: Boolean })
  activeFlag!: boolean;

  @Prop({ type: Date })
  createdDt!: Date;

  @Prop({ type: String })
  createdBy!: string;

  @Prop({ type: String })
  role!: string;

  @Prop({ type: [String] })
  permissions!: string[];

  @Prop({ type: String })
  managerId?: string;

  @Prop({ type: Date })
  updatedDt?: Date;

  @Prop({ type: String })
  updatedBy?: string;

  @Prop({ type: Date })
  lastAccessDt?: Date;
}

export const UsersSchema = SchemaFactory.createForClass(UsersEntity);

// F-007: the login id must be unique. Duplicates already in the data stop the
// build; run scripts/indexes/2026-12-11-unique-indexes.mongosh.js first.
UsersSchema.index(
  { publicId: 1 },
  { name: 'uniq_user_public_id', unique: true },
);
