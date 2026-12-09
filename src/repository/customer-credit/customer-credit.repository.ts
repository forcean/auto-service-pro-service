import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types } from 'mongoose';
import { AuthUser } from 'src/types/user.type';
import {
  CustomerCreditDocument,
  CustomerCreditEntity,
} from './customer-credit.schema';

@Injectable()
export class CustomerCreditRepository {
  constructor(
    @InjectModel(CustomerCreditEntity.name, 'autoservice')
    private readonly model: Model<CustomerCreditDocument>,
  ) {}

  async create(
    payload: {
      idempotencyKey?: string;
      creditNo: string;
      customerId: string;
      sourceWorkOrderNo: string;
      sourceInvoiceNo: string;
      sourcePaymentNo: string;
      amount: number;
    },
    user: AuthUser,
    session?: ClientSession,
  ) {
    const [credit] = await this.model.create(
      [{
        ...payload,
        customerId: new Types.ObjectId(payload.customerId),
        createdBy: user.publicId,
      }],
      { session },
    );
    return credit;
  }

  findAvailableByCustomerId(customerId: string, session?: ClientSession) {
    return this.model
      .find({
        customerId: new Types.ObjectId(customerId),
        isDeleted: false,
        $expr: {
          $gt: ['$amount', { $ifNull: ['$usedAmount', 0] }],
        },
      })
      .sort({ createdAt: 1, _id: 1 })
      .session(session ?? null)
      .lean();
  }

  async allocateAmount(
    creditId: string,
    allocation: { invoiceId: string; invoiceNo: string; amount: number },
    user: AuthUser,
    session?: ClientSession,
  ) {
    return this.model
      .findOneAndUpdate(
        {
          _id: new Types.ObjectId(creditId),
          isDeleted: false,
          $expr: {
            $gte: [
              {
                $subtract: [
                  '$amount',
                  { $ifNull: ['$usedAmount', 0] },
                ],
              },
              allocation.amount,
            ],
          },
        },
        {
          $inc: { usedAmount: allocation.amount },
          $push: {
            allocations: {
              ...allocation,
              invoiceId: new Types.ObjectId(allocation.invoiceId),
              allocatedBy: user.publicId,
            },
          },
        },
        { new: true, session },
      )
      .lean();
  }

  async releaseAllocation(
    creditNo: string,
    invoiceId: string,
    amount: number,
    session?: ClientSession,
  ) {
    const invoiceObjectId = new Types.ObjectId(invoiceId);
    return this.model
      .findOneAndUpdate(
        {
          creditNo,
          isDeleted: false,
          allocations: {
            $elemMatch: {
              invoiceId: invoiceObjectId,
              amount: { $gte: amount },
            },
          },
          $expr: {
            $gte: [{ $ifNull: ['$usedAmount', 0] }, amount],
          },
        },
        {
          $inc: { usedAmount: -amount },
          $pull: {
            allocations: {
              invoiceId: invoiceObjectId,
              amount: { $lte: amount + 0.005 },
            },
          },
        },
        { new: true, session },
      )
      .lean();
  }
}
