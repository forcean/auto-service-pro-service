import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types, Schema as MongooseSchema } from 'mongoose';
import {
  EAdditionalProblemStatus,
  ETaskBlockedReason,
  ETaskPriority,
  ETaskQcResult,
  ETaskQcReviewSource,
  ETaskStatus,
  ETaskType,
} from 'src/routes/task/enums/task.enum';
import { WorkOrderEntity } from '../work-order/work-order.schema';
import { UsersEntity } from '../users/users.schema';

export type WorkOrderTaskDocument = HydratedDocument<WorkOrderTaskEntity>;

@Schema({ _id: false })
export class MechanicItem {
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: UsersEntity.name,
    required: true,
  })
  mechanicId?: Types.ObjectId;

  @Prop()
  mechanicName!: string;
}
export const MechanicItemSchema = SchemaFactory.createForClass(MechanicItem);

@Schema({ timestamps: true })
export class AdditionalProblem {
  _id!: Types.ObjectId;
  createdAt?: Date;

  @Prop({ required: true, trim: true })
  description!: string;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'QuotationEntity' })
  reportedAgainstQuotationId?: Types.ObjectId;

  @Prop({ required: true })
  createdBy!: string;

  @Prop({
    type: String,
    enum: EAdditionalProblemStatus,
    default: EAdditionalProblemStatus.PENDING,
  })
  status!: EAdditionalProblemStatus;

  @Prop()
  approvedBy?: string;

  @Prop()
  approvedAt?: Date;

  @Prop()
  rejectedBy?: string;

  @Prop()
  rejectedAt?: Date;

  @Prop()
  rejectedReason?: string;
}
export const AdditionalProblemSchema =
  SchemaFactory.createForClass(AdditionalProblem);

@Schema({ _id: false })
export class TaskQcReview {
  @Prop({ type: String, enum: ETaskQcResult, required: true })
  result!: ETaskQcResult;

  @Prop({ trim: true })
  reason?: string;

  @Prop({ trim: true })
  reviewedBy?: string;

  @Prop({ type: Date })
  reviewedAt?: Date;

  @Prop({ type: String, enum: ETaskQcReviewSource })
  source?: ETaskQcReviewSource;
}
export const TaskQcReviewSchema = SchemaFactory.createForClass(TaskQcReview);

@Schema({ _id: false })
export class TaskAssignmentChange {
  @Prop({ type: [MechanicItemSchema], default: [] })
  previousMechanics!: MechanicItem[];

  @Prop({ type: [MechanicItemSchema], default: [] })
  nextMechanics!: MechanicItem[];

  @Prop({ required: true })
  changedBy!: string;

  @Prop({ required: true, type: Date })
  changedAt!: Date;

  @Prop({ maxlength: 1000 })
  handoffNote?: string;
}
export const TaskAssignmentChangeSchema =
  SchemaFactory.createForClass(TaskAssignmentChange);

@Schema({
  collection: 'work_order_tasks',
  timestamps: true,
})
export class WorkOrderTaskEntity {
  /** Operational branch assignment; unset for the current single-branch setup. */
  @Prop({ type: MongooseSchema.Types.ObjectId, index: true })
  branchId?: Types.ObjectId;

  @Prop({
    ref: WorkOrderEntity.name,
    required: true,
    index: true,
  })
  workOrderNo!: string;

  @Prop({
    required: true,
  })
  taskNo!: string;

  @Prop({
    required: true,
    trim: true,
  })
  title!: string;

  @Prop()
  description?: string;

  @Prop({
    type: String,
    enum: ETaskPriority,
    default: ETaskPriority.NORMAL,
  })
  priority!: ETaskPriority;

  /**
   * WAITING
   * ASSIGNED
   * IN_PROGRESS
   * PAUSED
   * FINISHED
   * CANCELLED
   */
  @Prop({
    type: String,
    enum: ETaskStatus,
    default: ETaskStatus.WAITING,
    index: true,
  })
  status!: ETaskStatus;

  @Prop({
    type: String,
    enum: ETaskType,
    default: ETaskType.EXECUTION,
    index: true,
  })
  taskType!: ETaskType;

  /** Parent GROUP task number, used to group parallel execution tasks. */
  @Prop({ index: true })
  parentTaskNo?: string;

  /** Optional execution tasks are visible on the board but do not block QC. */
  @Prop({ default: true })
  isRequired!: boolean;

  @Prop({ type: String, enum: ETaskBlockedReason, trim: true })
  blockedReason?: ETaskBlockedReason;

  @Prop({ type: [String], default: [] })
  dependsOn!: string[];

  @Prop({ default: 0, index: true })
  sortOrder!: number;

  @Prop({
    default: 0,
  })
  estimateMinute!: number;

  @Prop({
    default: 0,
  })
  actualMinute!: number;

  @Prop({
    default: 0,
    min: 0,
    max: 100,
  })
  progress!: number;

  @Prop({
    default: false,
    index: true,
  })
  isRework!: boolean;

  @Prop({
    type: [AdditionalProblemSchema],
    default: [],
  })
  additionalProblems!: AdditionalProblem[];

  @Prop({
    type: [TaskQcReviewSchema],
    default: [],
  })
  qcHistory!: TaskQcReview[];

  @Prop()
  plannedStartDate?: Date;

  @Prop()
  plannedFinishDate?: Date;

  @Prop()
  assignedAt?: Date;

  @Prop()
  startedAt?: Date;

  @Prop()
  pausedAt?: Date;

  @Prop()
  finishedAt?: Date;

  @Prop({
    type: [MechanicItemSchema],
    default: [],
  })
  mechanics!: MechanicItem[];

  @Prop({ type: [TaskAssignmentChangeSchema], default: [] })
  assignmentHistory!: TaskAssignmentChange[];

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
  createdDt?: string;

  @Prop()
  updatedBy?: string;

  @Prop()
  deletedBy?: string;

  @Prop()
  deletedDt?: Date;
}

export const WorkOrderTaskSchema =
  SchemaFactory.createForClass(WorkOrderTaskEntity);

WorkOrderTaskSchema.index({
  workOrderNo: 1,
  status: 1,
});

WorkOrderTaskSchema.index({
  'mechanics.mechanicId': 1,
  status: 1,
  plannedFinishDate: 1,
});

WorkOrderTaskSchema.index(
  {
    taskNo: 1,
  },
  {
    unique: true,
  },
);
