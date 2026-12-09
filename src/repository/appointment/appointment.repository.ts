import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types } from 'mongoose';

import { AuthUser } from 'src/types/user.type';
import {
  AppointmentDocument,
  AppointmentEntity,
  AppointmentStatus,
  AppointmentType,
} from './appointment.schema';

type AppointmentPayload = {
  customerName: string;
  phoneNumber: string;
  licensePlate?: string;
  vehicleId?: string;
  workOrderNo?: string;
  province?: string;
  serviceType: string;
  appointmentType: AppointmentType;
  appointmentAt: Date;
  durationMinutes: number;
  notificationStatus: string;
  note?: string;
};

type AppointmentUpdatePayload = Partial<
  AppointmentPayload & {
    status: AppointmentStatus;
    notifiedAt: Date;
    notifiedBy: string;
  }
>;

@Injectable()
export class AppointmentRepository {
  constructor(
    @InjectModel(AppointmentEntity.name, 'autoservice')
    private readonly model: Model<AppointmentDocument>,
  ) {}

  async findInRange(from: Date, to: Date) {
    return this.model
      .find({ appointmentAt: { $gte: from, $lt: to } })
      .sort({ appointmentAt: 1, createdAt: 1 })
      .lean();
  }

  async findById(id: string, session?: ClientSession) {
    return this.model
      .findById(id)
      .session(session ?? null)
      .lean();
  }

  findBookedPickupByWorkOrderNo(workOrderNo: string, session?: ClientSession) {
    return this.model
      .findOne({
        workOrderNo,
        appointmentType: 'VEHICLE_PICKUP',
        status: 'BOOKED',
      })
      .session(session ?? null)
      .lean();
  }

  async create(
    payload: AppointmentPayload,
    user: AuthUser,
    session?: ClientSession,
  ) {
    const record = {
      ...payload,
      createdBy: user.publicId,
      updatedBy: user.publicId,
      status: 'BOOKED',
      ...(payload.notificationStatus !== 'NOT_NOTIFIED'
        ? { notifiedAt: new Date(), notifiedBy: user.publicId }
        : {}),
    };
    const appointment = session
      ? (await this.model.create([record], { session }))[0]
      : await this.model.create(record);
    return appointment.toObject();
  }

  async update(
    id: string,
    payload: AppointmentUpdatePayload,
    user: AuthUser,
    session?: ClientSession,
  ) {
    return this.model
      .findByIdAndUpdate(
        id,
        { $set: { ...payload, updatedBy: user.publicId } },
        { new: true, session },
      )
      .lean();
  }

  async checkIn(
    id: string,
    queueDate: string,
    queueNumber: number,
    user: AuthUser,
  ) {
    return this.model
      .findOneAndUpdate(
        {
          _id: id,
          // Keep the transition atomic: a second receptionist must not replace
          // the first queue number if they click check-in at the same time.
          status: 'BOOKED',
        },
        {
          $set: {
            status: 'CHECKED_IN',
            queueDate,
            queueNumber,
            checkInAt: new Date(),
            updatedBy: user.publicId,
          },
        },
        { new: true },
      )
      .lean();
  }

  async linkWorkOrder(
    id: string,
    workOrder: { _id: unknown; workOrderNo: string },
    vehicleId: string,
    user: AuthUser,
    session?: ClientSession,
  ) {
    return this.model
      .findOneAndUpdate(
        {
          _id: id,
          status: 'CHECKED_IN',
          workOrderId: { $exists: false },
          workOrderNo: { $exists: false },
        },
        {
          $set: {
            workOrderId: workOrder._id,
            workOrderNo: workOrder.workOrderNo,
            vehicleId: new Types.ObjectId(vehicleId),
            updatedBy: user.publicId,
          },
        },
        { new: true, session },
      )
      .lean();
  }

  async completePickup(
    id: string,
    workOrderNo: string,
    user: AuthUser,
    session?: ClientSession,
  ) {
    return this.model
      .findOneAndUpdate(
        {
          _id: id,
          appointmentType: 'VEHICLE_PICKUP',
          status: 'BOOKED',
          workOrderNo,
        },
        {
          $set: {
            status: 'COMPLETED',
            deliveredAt: new Date(),
            deliveredBy: user.publicId,
            updatedBy: user.publicId,
          },
        },
        { new: true, session },
      )
      .lean();
  }
}
