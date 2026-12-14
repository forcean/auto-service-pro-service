import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { FilterQuery, Model } from 'mongoose';
import { AuditLogDocument, AuditLogEntity } from './audit-log.schema';
import { searchPattern } from 'src/common/utils/regex.util';

export type AuditLogListQuery = {
  page: number;
  limit: number;
  skip: number;
  actorPublicId?: string;
  action?: string;
  requestId?: string;
  outcome?: 'SUCCESS' | 'FAILURE';
  from?: Date;
  toExclusive?: Date;
};

@Injectable()
export class AuditLogRepository {
  constructor(
    @InjectModel(AuditLogEntity.name, 'autoservice')
    private readonly model: Model<AuditLogDocument>,
  ) {}

  async create(event: Omit<AuditLogEntity, 'createdAt' | 'updatedAt'>) {
    const [record] = await this.model.create([event]);
    return record.toObject();
  }

  list(query: AuditLogListQuery) {
    const filter: FilterQuery<AuditLogEntity> = {};
    if (query.actorPublicId) filter.actorPublicId = query.actorPublicId;
    if (query.requestId) filter.requestId = query.requestId;
    if (query.outcome) filter.outcome = query.outcome;
    const action = query.action?.trim();
    if (action) {
      filter.action = { $regex: searchPattern(action), $options: 'i' };
    }
    if (query.from || query.toExclusive) {
      filter.createdAt = {
        ...(query.from ? { $gte: query.from } : {}),
        ...(query.toExclusive ? { $lt: query.toExclusive } : {}),
      };
    }

    return Promise.all([
      this.model
        .find(filter)
        .select(
          'actorPublicId actorRole method action resource resourceId requestId outcome statusCode durationMs createdAt',
        )
        .sort({ createdAt: -1 })
        .skip(query.skip)
        .limit(query.limit)
        .lean(),
      this.model.countDocuments(filter),
    ]).then(([data, total]) => ({
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit),
      data,
    }));
  }
}
