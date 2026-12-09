import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types } from 'mongoose';
import { EBillingApprovalStatus } from 'src/routes/billing/enums/billing-approval.enum';
import {
  BillingApprovalDocument,
  BillingApprovalEntity,
} from './billing-approval.schema';

export type BillingApprovalRecord = BillingApprovalEntity & {
  _id: Types.ObjectId;
};

type NewBillingApproval = Omit<
  BillingApprovalEntity,
  'status' | 'decidedBy' | 'decidedAt' | 'decisionNote' | 'resultRef'
>;

@Injectable()
export class BillingApprovalRepository {
  constructor(
    @InjectModel(BillingApprovalEntity.name, 'autoservice')
    private readonly model: Model<BillingApprovalDocument>,
  ) {}

  async create(request: NewBillingApproval): Promise<BillingApprovalRecord> {
    const created = await this.model.create(request);
    return created.toObject<BillingApprovalRecord>();
  }

  findById(
    id: string,
    session?: ClientSession,
  ): Promise<BillingApprovalRecord | null> {
    return this.model
      .findById(new Types.ObjectId(id))
      .session(session ?? null)
      .lean<BillingApprovalRecord>();
  }

  findByIdempotencyKey(
    idempotencyKey: string,
  ): Promise<BillingApprovalRecord | null> {
    return this.model.findOne({ idempotencyKey }).lean<BillingApprovalRecord>();
  }

  async list(
    filter: { status?: EBillingApprovalStatus },
    skip: number,
    limit: number,
  ): Promise<{ data: BillingApprovalRecord[]; total: number }> {
    const query = filter.status ? { status: filter.status } : {};
    const [data, total] = await Promise.all([
      this.model
        .find(query)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean<BillingApprovalRecord[]>(),
      this.model.countDocuments(query),
    ]);
    return { data, total };
  }

  /**
   * Moves a pending request to its decision. The filter keeps a request from
   * being decided twice or by the person who asked for it.
   */
  decide(
    id: string,
    status: EBillingApprovalStatus.APPROVED | EBillingApprovalStatus.REJECTED,
    decidedBy: string,
    note: string | undefined,
    session?: ClientSession,
  ): Promise<BillingApprovalRecord | null> {
    return this.model
      .findOneAndUpdate(
        {
          _id: new Types.ObjectId(id),
          status: EBillingApprovalStatus.PENDING,
          requestedBy: { $ne: decidedBy },
        },
        {
          $set: {
            status,
            decidedBy,
            decidedAt: new Date(),
            decisionNote: note,
          },
        },
        { new: true, session },
      )
      .lean<BillingApprovalRecord>();
  }

  setResult(
    id: string,
    resultRef: string,
    session?: ClientSession,
  ): Promise<BillingApprovalRecord | null> {
    return this.model
      .findByIdAndUpdate(
        new Types.ObjectId(id),
        { $set: { resultRef } },
        { new: true, session },
      )
      .lean<BillingApprovalRecord>();
  }
}
