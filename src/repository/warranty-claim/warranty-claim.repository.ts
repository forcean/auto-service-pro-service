import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model } from 'mongoose';

import { AuthUser } from 'src/types/user.type';
import {
  WarrantyClaimDocument,
  WarrantyClaimEntity,
  WarrantyClaimStatus,
} from './warranty-claim.schema';

type CreateClaimPayload = {
  claimNo: string;
  originalWorkOrderId: unknown;
  originalWorkOrderNo: string;
  vehicleId: unknown;
  description: string;
  warrantyDays: number;
  warrantyExpiresAt: Date;
  createdAt: Date;
  isWithinWarranty: boolean;
};

@Injectable()
export class WarrantyClaimRepository {
  constructor(
    @InjectModel(WarrantyClaimEntity.name, 'autoservice')
    private readonly model: Model<WarrantyClaimDocument>,
  ) {}

  async create(payload: CreateClaimPayload, user: AuthUser) {
    const claim = await this.model.create({
      ...payload,
      createdBy: user.publicId,
    });
    return claim.toObject();
  }

  findById(id: string, session?: ClientSession) {
    const query = this.model.findById(id);
    if (session) query.session(session);
    return query.lean();
  }

  findAll(status?: WarrantyClaimStatus) {
    return this.model
      .aggregate([
        { $match: status ? { status } : {} },
        { $sort: { createdAt: -1 } },
        {
          $lookup: {
            from: 'work_orders',
            localField: 'followUpWorkOrderNo',
            foreignField: 'workOrderNo',
            as: 'followUpWorkOrder',
          },
        },
        {
          $addFields: {
            followUpWorkOrderStatus: {
              $arrayElemAt: ['$followUpWorkOrder.status', 0],
            },
          },
        },
        { $project: { followUpWorkOrder: 0 } },
      ])
      .exec();
  }

  approve(
    id: string,
    followUpWorkOrderNo: string,
    followUpWorkOrderId: string,
    user: AuthUser,
    session?: ClientSession,
  ) {
    const query = this.model.findOneAndUpdate(
      { _id: id, status: 'OPEN' },
      {
        $set: {
          status: 'APPROVED',
          followUpWorkOrderNo,
          followUpWorkOrderId,
          reviewedBy: user.publicId,
          reviewedAt: new Date(),
        },
      },
      { new: true, session },
    );
    return query.lean();
  }

  reject(id: string, rejectionReason: string, user: AuthUser) {
    return this.model
      .findOneAndUpdate(
        { _id: id, status: 'OPEN' },
        {
          $set: {
            status: 'REJECTED',
            rejectionReason,
            reviewedBy: user.publicId,
            reviewedAt: new Date(),
          },
        },
        { new: true },
      )
      .lean();
  }

  close(id: string, user: AuthUser) {
    return this.model
      .findOneAndUpdate(
        { _id: id, status: 'APPROVED' },
        {
          $set: {
            status: 'CLOSED',
            closedBy: user.publicId,
            closedAt: new Date(),
          },
        },
        { new: true },
      )
      .lean();
  }
}
