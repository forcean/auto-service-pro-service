import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { EVehicleStatus } from 'src/routes/vehicles-management/enums/customers-vehicle.enum';
import { Types, Schema as MongooseSchema } from 'mongoose';
import { CustomerEntity } from '../customer/customer.schema';

export class Vehicle {
  @Prop({ type: String })
  brand!: string;

  @Prop({ type: String })
  brandCode!: string;

  @Prop({ type: String })
  model!: string;

  @Prop({ type: String })
  modelCode!: string;

  @Prop({ type: String })
  generation!: string;

  @Prop({ type: String })
  platform!: string;

  @Prop({ type: Number })
  yearFrom!: number;

  @Prop({ type: Number })
  yearTo!: number;

  @Prop([
    {
      code: String,
      fuel: String,
    },
  ])
  engines!: {
    code: string;
    fuel: string;
  }[];

  @Prop({ type: Boolean, default: true })
  isActive!: boolean;
}

/** Who owned a vehicle at a point in time (F-040). */
@Schema({ _id: false })
export class VehicleOwnerSnapshot {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: CustomerEntity.name })
  customerId?: Types.ObjectId;

  @Prop({ type: String })
  firstname!: string;

  @Prop({ type: String })
  lastname!: string;

  @Prop({ type: String })
  phoneNumber!: string;

  @Prop({ type: String })
  billingName?: string;

  @Prop({ type: String })
  taxId?: string;

  @Prop({ type: String })
  billingAddress?: string;

  @Prop({ type: String })
  branchNo?: string;
}

/** A previous owner and when the vehicle left them (F-040). */
@Schema({ _id: false })
export class VehicleOwnershipRecord extends VehicleOwnerSnapshot {
  @Prop({ type: Date, required: true })
  until!: Date;

  @Prop({ type: String, required: true })
  changedBy!: string;
}

export const OWNER_SNAPSHOT_FIELDS = [
  'customerId',
  'firstname',
  'lastname',
  'phoneNumber',
  'billingName',
  'taxId',
  'billingAddress',
  'branchNo',
] as const;

@Schema({ collection: 'customersVehicle' })
export class CustomersVehicleEntity {
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: CustomerEntity.name,
    index: true,
  })
  customerId?: Types.ObjectId;

  @Prop({ required: true, type: String })
  firstname!: string;

  @Prop({ required: true, type: String })
  lastname!: string;

  @Prop({ required: true, type: String })
  phoneNumber!: string;

  @Prop({ type: String })
  billingName?: string;

  @Prop({ type: String })
  taxId?: string;

  @Prop({ type: String })
  billingAddress?: string;

  @Prop({ type: String })
  branchNo?: string;

  @Prop({ required: true, type: String })
  licensePlate!: string;

  @Prop({ required: true, type: String })
  province!: string;

  @Prop({ required: true, type: Vehicle, _id: false })
  vehicle!: Vehicle;

  @Prop({ type: String, required: true, enum: EVehicleStatus })
  status!: EVehicleStatus;

  @Prop({ required: true, type: String })
  vin!: string;

  @Prop({ type: String })
  engine_no?: string;

  @Prop({ type: String })
  color?: string;

  @Prop({ required: true, type: String })
  mileage!: string;

  @Prop({ type: Date })
  registrationDt!: Date;

  @Prop({ type: String })
  createdBy!: string;

  @Prop({ type: Date })
  updatedDt!: Date;

  @Prop({ type: String })
  updatedBy!: string;

  /**
   * Soft delete (F-038): a deleted vehicle keeps its id, so documents that
   * reference it still resolve, but it no longer appears or accepts work.
   */
  /** Previous owners, oldest first. The current owner is the fields above. */
  @Prop({ type: [VehicleOwnershipRecord], default: undefined })
  ownershipHistory?: VehicleOwnershipRecord[];

  @Prop({ type: Boolean, default: false })
  isDeleted!: boolean;

  @Prop({ type: Date })
  deletedAt?: Date;

  @Prop({ type: String })
  deletedBy?: string;
}

export const CustomersVehicleSchema = SchemaFactory.createForClass(
  CustomersVehicleEntity,
);

// F-039: one active vehicle per plate and province. Deleted vehicles (F-038)
// are left out so a plate can be registered again. Rows created before
// isDeleted existed must be backfilled with isDeleted: false, and duplicates
// removed, before the build: scripts/indexes/2026-12-11-unique-indexes.mongosh.js.
CustomersVehicleSchema.index(
  { licensePlate: 1, province: 1 },
  {
    name: 'uniq_active_vehicle_plate',
    unique: true,
    partialFilterExpression: { isDeleted: false },
  },
);
