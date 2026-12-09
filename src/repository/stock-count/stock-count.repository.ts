import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types } from 'mongoose';
import {
  StockCountDocument,
  StockCountEntity,
  StockCountItem,
} from './stock-count.schema';

@Injectable()
export class StockCountRepository {
  constructor(
    @InjectModel(StockCountEntity.name, 'autoservice')
    private readonly model: Model<StockCountDocument>,
  ) {}

  findOpen(session?: ClientSession) {
    return this.model
      .findOne({ status: 'OPEN' })
      .session(session ?? null)
      .lean()
      .exec();
  }

  findByNo(countNo: string, session?: ClientSession) {
    return this.model
      .findOne({ countNo })
      .session(session ?? null)
      .lean()
      .exec();
  }

  async create(data: StockCountEntity, session: ClientSession) {
    const [count] = await this.model.create([data], { session });
    return count.toObject();
  }

  async saveLine(
    countNo: string,
    productId: string,
    actualQuantity: number | null,
    remark: string | undefined,
    userId: string,
    session?: ClientSession,
  ) {
    const filter = {
      countNo,
      status: 'OPEN',
      'items.productId': new Types.ObjectId(productId),
    };
    const update =
      actualQuantity === null
        ? {
            $unset: {
              'items.$.actualQuantity': 1,
              'items.$.countedAt': 1,
              'items.$.countedBy': 1,
              'items.$.remark': 1,
            },
            $set: { updatedBy: userId },
          }
        : {
            $set: {
              'items.$.actualQuantity': actualQuantity,
              'items.$.countedAt': new Date(),
              'items.$.countedBy': userId,
              ...(remark?.trim() ? { 'items.$.remark': remark.trim() } : {}),
              updatedBy: userId,
            },
            ...(!remark?.trim() ? { $unset: { 'items.$.remark': 1 } } : {}),
          };
    const result = await this.model.updateOne(filter, update, { session });
    if (result.matchedCount !== 1) return null;

    const count = await this.findByNo(countNo, session);
    return (
      count?.items.find((item) => String(item.productId) === productId) ?? null
    );
  }

  complete(
    countNo: string,
    items: StockCountItem[],
    userId: string,
    completedAt: Date,
    session: ClientSession,
  ) {
    return this.model
      .findOneAndUpdate(
        { countNo, status: 'OPEN' },
        {
          $set: {
            items,
            status: 'COMPLETED',
            completedAt,
            completedBy: userId,
            updatedBy: userId,
          },
        },
        { new: true, session },
      )
      .lean();
  }

  cancel(countNo: string, userId: string, cancelledAt: Date) {
    return this.model
      .findOneAndUpdate(
        { countNo, status: 'OPEN' },
        {
          $set: {
            status: 'CANCELLED',
            cancelledAt,
            cancelledBy: userId,
            updatedBy: userId,
          },
        },
        { new: true },
      )
      .lean();
  }

  list(pagination: { page: number; limit: number; skip: number }) {
    const filter = { status: { $ne: 'OPEN' } };
    return Promise.all([
      this.model
        .find(filter)
        .select(
          'countNo status itemCount startedAt startedBy completedAt completedBy cancelledAt cancelledBy createdAt',
        )
        .sort({ createdAt: -1 })
        .skip(pagination.skip)
        .limit(pagination.limit)
        .lean(),
      this.model.countDocuments(filter),
    ]).then(([data, total]) => ({
      page: pagination.page,
      limit: pagination.limit,
      total,
      totalPages: Math.ceil(total / pagination.limit),
      data,
    }));
  }
}
