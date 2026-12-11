import { Inject, Injectable, Logger } from '@nestjs/common';
import { BusinessException } from 'src/common/exceptions/business.exception';
import { getPagination } from 'src/common/utils/pagination.util';
import { AuditLogRepository } from 'src/repository/audit-log/audit-log.repository';
import { AuditOutcome } from 'src/repository/audit-log/audit-log.schema';
import { AuthUser } from 'src/types/user.type';
import { AuditLogQueryDto } from 'src/routes/platform-admin/dtos/audit-log.dto';
import { EUserRole } from 'src/common/dto/roles.enum';

@Injectable()
export class AuditLogService {
  private readonly logger = new Logger('BusinessAudit');

  constructor(
    @Inject(AuditLogRepository) private readonly repository: AuditLogRepository,
  ) {}

  async record(event: {
    actorId?: string;
    actorPublicId: string;
    actorRole: string;
    method: string;
    action: string;
    resource: string;
    resourceId?: string;
    changedFields?: string[];
    requestId?: string;
    durationMs?: number;
    outcome: AuditOutcome;
    statusCode: number;
  }) {
    this.logger.log(
      JSON.stringify({
        eventType: 'business_audit',
        schemaVersion: 1,
        ...event,
      }),
    );
    return this.repository.create(event);
  }

  list(user: AuthUser, query: AuditLogQueryDto) {
    if (user.role !== EUserRole.SystemOwner) {
      throw new BusinessException('4030', 'System owner role is required');
    }

    const pagination = getPagination(query);
    const from = query.startDate
      ? this.startOfBangkokDay(query.startDate)
      : undefined;
    const toExclusive = query.endDate
      ? this.endOfBangkokDayExclusive(query.endDate)
      : undefined;
    if (query.startDate && query.endDate && query.startDate > query.endDate) {
      throw new BusinessException(
        '4001',
        'Audit log start date must not be after end date',
      );
    }

    return this.repository.list({
      ...pagination,
      actorPublicId: query.actorPublicId?.trim() || undefined,
      action: query.action,
      requestId: query.requestId?.trim() || undefined,
      outcome: query.outcome,
      from,
      toExclusive,
    });
  }

  private startOfBangkokDay(value: string): Date {
    return new Date(value.slice(0, 10) + 'T00:00:00.000+07:00');
  }

  private endOfBangkokDayExclusive(value: string): Date {
    const end = this.startOfBangkokDay(value);
    end.setUTCDate(end.getUTCDate() + 1);
    return end;
  }
}
