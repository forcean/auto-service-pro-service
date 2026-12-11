import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types } from 'mongoose';
import { AuthUser } from 'src/types/user.type';
import {
  ServiceHistoryDocument,
  ServiceHistoryEntity,
} from './service-history.schema';

@Injectable()
export class ServiceHistoryRepository {
  constructor(
    @InjectModel(ServiceHistoryEntity.name, 'autoservice')
    private readonly model: Model<ServiceHistoryDocument>,
  ) {}

  async create(
    payload: Record<string, unknown>,
    _user: AuthUser,
    session?: ClientSession,
  ) {
    const [history] = await this.model.create(
      [
        {
          ...payload,
          workOrderId: new Types.ObjectId(String(payload['workOrderId'])),
          vehicleId: new Types.ObjectId(String(payload['vehicleId'])),
        },
      ],
      { session },
    );
    return history;
  }

  async existsByVehicleId(vehicleId: string): Promise<boolean> {
    const found = await this.model.exists({
      vehicleId: new Types.ObjectId(vehicleId),
      isDeleted: { $ne: true },
    });
    return found !== null;
  }

  async findByWorkOrder(workOrderId: string, session?: ClientSession) {
    return this.model
      .findOne({
        $or: [
          { workOrderId: new Types.ObjectId(workOrderId) },
          {
            $expr: {
              $eq: [
                {
                  $convert: {
                    input: '$workOrderId',
                    to: 'string',
                    onError: null,
                    onNull: null,
                  },
                },
                workOrderId,
              ],
            },
          },
        ],
        isDeleted: { $ne: true },
      })
      .session(session ?? null)
      .lean();
  }

  async findByVehicleId(vehicleId: string) {
    const normalizedVehicleId = new Types.ObjectId(vehicleId);

    return this.model
      .find({
        isDeleted: { $ne: true },
        // New records store only the ObjectId. Older records were written
        // while the work order relation was populated, leaving the complete
        // vehicle object in this field. Keep both forms readable until the
        // historical collection is migrated.
        $or: [
          { vehicleId: normalizedVehicleId },
          { 'vehicleId._id': normalizedVehicleId },
          {
            $expr: {
              $or: [
                {
                  $eq: [
                    {
                      $convert: {
                        input: '$vehicleId',
                        to: 'string',
                        onError: null,
                        onNull: null,
                      },
                    },
                    vehicleId,
                  ],
                },
                {
                  $eq: [
                    {
                      $convert: {
                        input: '$vehicleId._id',
                        to: 'string',
                        onError: null,
                        onNull: null,
                      },
                    },
                    vehicleId,
                  ],
                },
              ],
            },
          },
        ],
      })
      .populate({
        path: 'workOrderId',
        select: 'advisorId internalRemark inspections',
        populate: {
          path: 'advisorId',
          select: 'firstname lastname publicId',
        },
      })
      .sort({ createdAt: -1 })
      .lean();
  }
}
