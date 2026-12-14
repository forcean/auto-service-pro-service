import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types, Schema as MongooseSchema } from 'mongoose';
import {
  EFuelLevel,
  EWorkOrderStatus,
  OPEN_WORK_ORDER_STATUSES,
} from 'src/routes/work-order/enums/work-order.enum';
import { VehiclesEntity } from '../vehicles/vehicles.schema';
import { UsersEntity } from '../users/users.schema';
import {
  CustomersVehicleEntity,
  VehicleOwnerSnapshot,
} from '../customers-vehicle/customers-vehicle.schema';

export type WorkOrderDocument = HydratedDocument<WorkOrderEntity>;

@Schema({ _id: false })
export class Complaint {
  @Prop({ required: true })
  title!: string;

  @Prop()
  description?: string;
}

@Schema({ _id: false })
export class InspectionItem {
  @Prop({ required: true })
  item!: string;

  @Prop({
    type: String,
    enum: ['NOT_CHECKED', 'GOOD', 'WARNING', 'BAD'],
    default: 'NOT_CHECKED',
  })
  status!: string;

  @Prop()
  remark?: string;
}

@Schema({ _id: false })
export class CustomerContactLog {
  @Prop({ type: String, enum: ['PHONE'], required: true })
  method!: 'PHONE';

  @Prop({ required: true, default: Date.now })
  contactedAt!: Date;

  @Prop({ required: true })
  contactedBy!: string;

  @Prop({ maxlength: 500 })
  note?: string;
}

@Schema({
  timestamps: true,
  collection: 'work_orders',
})
export class WorkOrderEntity {
  /** Operational branch assignment; unset for the current single-branch setup. */
  @Prop({ type: MongooseSchema.Types.ObjectId, index: true })
  branchId?: Types.ObjectId;

  @Prop({
    required: true,
    unique: true,
    index: true,
  })
  workOrderNo!: string;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: CustomersVehicleEntity.name,
    required: true,
    index: true,
  })
  vehicleId!: Types.ObjectId;

  /**
   * The vehicle's owner when the job was opened (F-040). Shown instead of the
   * vehicle's current owner once the vehicle changes hands. Absent on legacy
   * work orders.
   */
  @Prop({ type: VehicleOwnerSnapshot, _id: false })
  ownerSnapshot?: VehicleOwnerSnapshot;

  /** Reception appointment that produced this job; absent for walk-ins/legacy jobs. */
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'AppointmentEntity',
    index: true,
  })
  appointmentId?: Types.ObjectId;

  @Prop({
    type: String,
    enum: ['STANDARD', 'WARRANTY'],
    default: 'STANDARD',
    index: true,
  })
  workOrderType!: 'STANDARD' | 'WARRANTY';

  /** Warranty jobs are operational work but must never be invoiced to the customer. */
  @Prop({ default: false, index: true })
  billingExempt!: boolean;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'WarrantyClaimEntity',
    index: true,
  })
  warrantyClaimId?: Types.ObjectId;

  @Prop({
    type: String,
    enum: EWorkOrderStatus,
    default: EWorkOrderStatus.OPEN,
    index: true,
  })
  status!: EWorkOrderStatus;

  @Prop({
    required: true,
  })
  mileage!: number;

  @Prop({
    type: String,
    enum: EFuelLevel,
  })
  fuelLevel?: EFuelLevel;

  @Prop({
    type: [Complaint],
    default: [],
  })
  complaints!: Complaint[];

  @Prop({
    default: false,
  })
  inspectionRequired!: boolean;

  @Prop({
    type: [InspectionItem],
    default: [],
  })
  inspections!: InspectionItem[];

  @Prop()
  diagnosis?: string;

  @Prop({ type: Date })
  diagnosisUpdatedAt?: Date;

  @Prop()
  diagnosisUpdatedBy?: string;

  @Prop({ type: Date })
  inspectionDataUpdatedAt?: Date;

  @Prop()
  inspectionDataUpdatedBy?: string;

  @Prop()
  customerRemark?: string;

  @Prop()
  internalRemark?: string;

  /** Manual record of customer calls made by the service team. */
  @Prop({ type: [CustomerContactLog], default: [] })
  customerContactLogs!: CustomerContactLog[];

  @Prop({
    type: [String],
    default: [],
  })
  images!: string[];

  @Prop({
    required: true,
    default: Date.now,
  })
  checkInDate!: Date;

  @Prop()
  expectedFinishDate?: Date;

  @Prop({ type: Date })
  deliveredAt?: Date;

  @Prop({ type: String })
  deliveredBy?: string;

  /** Reserved when a pickup is booked and retained when delivery is completed. */
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'AppointmentEntity' })
  pickupAppointmentId?: Types.ObjectId;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'QuotationEntity',
  })
  currentQuotationId?: Types.ObjectId;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'Invoice',
  })
  invoiceId?: Types.ObjectId;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: UsersEntity.name,
  })
  advisorId?: Types.ObjectId;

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

  /**
   * Bumped by every part-issue creation (F-021). The write makes concurrent
   * creations for one work order conflict, so the quotation-quantity check
   * cannot be passed twice.
   */
  @Prop({ type: Number, default: 0 })
  partIssueRevision!: number;
}

export const WorkOrderSchema = SchemaFactory.createForClass(WorkOrderEntity);

WorkOrderSchema.index({ createdAt: -1 });

// D-3: the hot reads. The list filters by status and sorts by checkInDate
// (its default order); vehicle pages read one vehicle's history newest first.
WorkOrderSchema.index({ checkInDate: -1 });
WorkOrderSchema.index({ status: 1, checkInDate: -1 });
WorkOrderSchema.index({ vehicleId: 1, checkInDate: -1 });

// Owner decision D10: a vehicle may have only one open work order. The index
// makes concurrent creations for the same vehicle fail instead of both
// succeeding. `$in` in a partial filter needs MongoDB 6.0 or newer.
WorkOrderSchema.index(
  { vehicleId: 1 },
  {
    name: 'uniq_open_work_order_per_vehicle',
    unique: true,
    partialFilterExpression: {
      isDeleted: false,
      status: { $in: [...OPEN_WORK_ORDER_STATUSES] },
    },
  },
);
