import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type AuditLogDocument = HydratedDocument<AuditLogEntity>;
export type AuditOutcome = 'SUCCESS' | 'FAILURE';

@Schema({ collection: 'audit_logs', timestamps: true })
export class AuditLogEntity {
  @Prop()
  actorId?: string;

  @Prop({ required: true, index: true })
  actorPublicId!: string;

  @Prop({ required: true, index: true })
  actorRole!: string;

  @Prop({ required: true })
  method!: string;

  @Prop({ required: true, index: true })
  action!: string;

  @Prop({ required: true, index: true })
  resource!: string;

  @Prop()
  resourceId?: string;

  @Prop({ type: [String] })
  changedFields?: string[];

  @Prop({ index: true })
  requestId?: string;

  @Prop({ min: 0 })
  durationMs?: number;

  @Prop({ required: true, enum: ['SUCCESS', 'FAILURE'], index: true })
  outcome!: AuditOutcome;

  @Prop({ required: true })
  statusCode!: number;

  createdAt!: Date;
  updatedAt!: Date;
}

export const AuditLogSchema = SchemaFactory.createForClass(AuditLogEntity);
AuditLogSchema.index({ createdAt: -1 });
AuditLogSchema.index({ actorPublicId: 1, createdAt: -1 });
